// Package server exposes the dashboard over HTTP: the embedded frontend,
// a Server-Sent Events stream of widget state and remote-control input,
// and a small JSON API used by the phone remote.
package server

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/DarioRomano/PiDash/internal/apps"
	"github.com/DarioRomano/PiDash/internal/bluetooth"
	"github.com/DarioRomano/PiDash/internal/config"
	"github.com/DarioRomano/PiDash/internal/games"
	"github.com/DarioRomano/PiDash/internal/hass"
	"github.com/DarioRomano/PiDash/internal/hearth"
	"github.com/DarioRomano/PiDash/internal/input"
	"github.com/DarioRomano/PiDash/internal/kiosk"
	"github.com/DarioRomano/PiDash/internal/logring"
	"github.com/DarioRomano/PiDash/internal/maps"
	"github.com/DarioRomano/PiDash/internal/photos"
	"github.com/DarioRomano/PiDash/internal/pihole"
	"github.com/DarioRomano/PiDash/internal/playing"
	"github.com/DarioRomano/PiDash/internal/power"
	"github.com/DarioRomano/PiDash/internal/providers"
	"github.com/DarioRomano/PiDash/internal/providers/calendar"
	"github.com/DarioRomano/PiDash/internal/providers/departures"
	"github.com/DarioRomano/PiDash/internal/providers/weather"
	"github.com/DarioRomano/PiDash/internal/radar"
	"github.com/DarioRomano/PiDash/internal/radio"
	"github.com/DarioRomano/PiDash/internal/receivers"
	"github.com/DarioRomano/PiDash/internal/settings"
	"github.com/DarioRomano/PiDash/internal/sound"
	"github.com/DarioRomano/PiDash/internal/tv"
	"github.com/DarioRomano/PiDash/internal/update"
	"github.com/DarioRomano/PiDash/internal/videos"
)

// Server is the PiDash HTTP server.
type Server struct {
	cfg       config.Config
	log       *slog.Logger
	hub       *hub
	runner    *providers.Runner
	kiosk     *kiosk.Controller
	apps      *apps.Manager
	photos    *photos.Service // nil when no photo source is configured
	input     *input.Service
	tv        *tv.Service
	updater   *update.Service
	remote    *input.Remote
	bluetooth bluetooth.Manager
	sound     sound.Manager
	watchdog  *kiosk.Watchdog
	// liveHidden are the hidden tiles as last changed from the TV; nil when
	// they are still as this program found them at its start.
	liveMu     sync.Mutex
	liveHidden *[]string
	// volumeSteps carries the remote's volume presses to whoever applies them.
	volumeSteps chan int
	// ownNames are names this Pi is known by, beyond a home network's usual ones.
	ownNames []string
	// dev is set while developing (-mock): the pages may then be served by
	// a development server on this machine.
	dev  bool
	maps *maps.Tiles
	// art is the slideshow of paintings that can stand in for the photos;
	// nil when it is not offered. It is started the first time it is wanted.
	art      *photos.Service
	artOn    atomic.Bool
	artStart sync.Once
	// runCtx ends when the server stops.
	runCtx context.Context
	radar  *radar.Radar
	videos *videos.Library
	// port is where the server listens, once it does.
	port   atomic.Int32
	player Player
	games  *games.Library
	power  power.Control
	// lastSound is what the dashboard was last told about the sound outputs,
	// for pages that connect later.
	soundMu    sync.Mutex
	lastSound  *sound.Status
	problems   *logring.Ring
	photoState string
	pin        pinGuard
	// tvCode guards the backup where no PIN does.
	tvCode     tvCode
	version    string
	standalone bool
	speakers   *receivers.Service
	pihole     Pihole
	piholeMu   sync.Mutex
	piholeAt   time.Time
	piholeLast *pihole.Overview
	hearth     Hearth
	hearthMu   sync.Mutex
	hearthAt   time.Time
	hearthLast *hearth.Game
	// pair is the code on the TV for connecting Hearth from its app (hearthpair.go).
	pair       pairing
	firstStart bool
	urlFile    string
	static     fs.FS

	noticeMu sync.Mutex
	notices  []string

	settings   *settings.Store
	baseListen string
	// weatherLookup replaces the weather service in tests.
	weatherLookup func(ctx context.Context, location string) (string, error)
	// stopLookup replaces the timetable service likewise.
	stopLookup func(ctx context.Context, stop string) (string, error)
	started    int64
	restart    chan struct{}
	restartOne sync.Once
	mux        *http.ServeMux
}

// Deps are the services the HTTP server exposes.
type Deps struct {
	Kiosk  *kiosk.Controller
	Apps   *apps.Manager
	Photos *photos.Service // nil when no photo source is configured
	Input  *input.Service
	TV     *tv.Service
	// TestHooks adds endpoints the end-to-end tests need. Never set outside
	// development (-mock).
	TestHooks bool
	// PhotoStatePath is where the slideshow keeps its chosen folders, for
	// restoring a backup while no photo source is set up.
	PhotoStatePath string
	// Updater looks for and installs new releases; may be nil.
	Updater *update.Service
	// Remote reads the TV remote and game controllers; nil when it does not
	// (-mock). Problems holds the latest warnings; may be nil. Both are for
	// the status page.
	Remote   *input.Remote
	Problems *logring.Ring
	// Bluetooth manages the Pi's Bluetooth devices; may be nil.
	Bluetooth bluetooth.Manager
	// Sound chooses the sound output and its volume; may be nil.
	Sound sound.Manager
	// Maps holds the map shown beside a photo; nil when no map is wanted.
	Maps *maps.Tiles
	// Art is the slideshow of paintings; nil when it is not offered.
	Art *photos.Service
	// Radar fetches the rain radar's pictures; nil when it is not wanted.
	Radar *radar.Radar
	// PretendTV is the TV of development mode, when one is pretended.
	PretendTV *tv.Pretend
	// Videos is the folders of films and the program that plays them; nil
	// when none are set up.
	Videos *videos.Library
	// Watchdog is told when the dashboard on the TV reports in; may be nil.
	Watchdog *kiosk.Watchdog
	// Playing knows what music is playing; may be nil.
	Playing Player
	// Games wakes the PC before one of its games is started; may be nil.
	Games *games.Library
	// Power restarts the Pi or switches it off; may be nil.
	Power power.Control
	// Version is the PiDash version, shown on the phone remote.
	Version string
	// Standalone is set where only the dashboard is served (a container).
	Standalone bool
	// FirstStart is set when PiDash started with nothing set up: no place
	// for the weather, no photos, no saved settings.
	FirstStart bool
	// Speakers is the Pi as a speaker for phones; may be nil.
	Speakers *receivers.Service
	// Pihole is the Pi-hole whose day the TV shows; nil for none.
	Pihole Pihole
	// Hearth is the household's Hearth server, whose game the TV shows; nil for none.
	Hearth Hearth
	// Notices are start-up problems to show on the TV.
	Notices []string
	// URLFile is where the address actually in use is recorded for the
	// launcher; empty to skip.
	URLFile string
	// Settings is what the settings page reads and writes.
	Settings *settings.Store
	// BaseListen is the address config.toml asks for, before any remembered
	// port fallback.
	BaseListen string
	// NewRunner builds the provider runner around the server's publish function.
	NewRunner func(publish func(providers.Entry)) *providers.Runner
}

// New wires the HTTP handlers. static is the built frontend (web/dist).
func New(cfg config.Config, log *slog.Logger, static fs.FS, d Deps) *Server {
	k, am, ps, newRunner := d.Kiosk, d.Apps, d.Photos, d.NewRunner
	s := &Server{cfg: cfg, log: log, hub: newHub(), kiosk: k, apps: am, photos: ps, input: d.Input, tv: d.TV,
		pin: pinGuard{pin: cfg.Remote.PIN}, version: d.Version, standalone: d.Standalone, speakers: d.Speakers, pihole: d.Pihole, hearth: d.Hearth, firstStart: d.FirstStart, urlFile: d.URLFile, notices: d.Notices,
		settings: d.Settings, baseListen: d.BaseListen, started: time.Now().UnixMilli(), restart: make(chan struct{}),
		static: static, mux: http.NewServeMux()}
	s.runner = newRunner(func(e providers.Entry) { s.hub.broadcast("state", e) })

	s.mux.HandleFunc("GET /healthz", s.handleHealth)
	s.mux.HandleFunc("GET /events", s.handleEvents)
	s.mux.HandleFunc("GET /api/config", s.handleConfig)
	s.mux.HandleFunc("GET /api/state", s.handleState)
	s.mux.HandleFunc("GET /api/status", s.handleStatus)
	s.mux.HandleFunc("POST /api/alive", s.handleAlive)
	s.mux.HandleFunc("GET /api/wifi", s.handleWifi)
	s.mux.HandleFunc("POST /api/power/{action}", s.handlePower)
	s.mux.HandleFunc("GET /api/playing", s.handlePlaying)
	s.mux.HandleFunc("GET /api/playing/art", s.handlePlayingArt)
	s.mux.HandleFunc("POST /api/playing/{button}", s.handlePlayingControl)
	s.mux.HandleFunc("GET /api/sound", s.handleSound)
	s.mux.HandleFunc("POST /api/sound/{action}", s.handleSoundAction)
	s.mux.HandleFunc("GET /api/bluetooth", s.handleBluetooth)
	s.mux.HandleFunc("POST /api/bluetooth/{action}", s.handleBluetoothAction)
	s.mux.HandleFunc("POST /api/input", s.handleInput)
	if d.TestHooks {
		// For the end-to-end tests: a button press as if read from the TV remote.
		s.mux.HandleFunc("POST /api/test/remote", func(w http.ResponseWriter, r *http.Request) {
			var req struct {
				Action string `json:"action"`
				Repeat bool   `json:"repeat"`
				// Pad makes it a press on a game controller of that kind.
				Pad string `json:"pad"`
				// Open asks for a page instead, as a controller that woke the TV does.
				Open string `json:"open"`
			}
			if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil || (req.Action == "" && req.Open == "") {
				http.Error(w, "bad request", http.StatusBadRequest)
				return
			}
			switch {
			case req.Open != "":
				s.OpenPage(req.Open)
			case req.Pad != "":
				s.RemoteActionFrom(req.Action, req.Pad)
			case req.Action == "channel-up" || req.Action == "channel-down":
				// As the remote's reader does it: the volume if the sound
				// goes to headphones, the next or previous photo otherwise.
				if up := req.Action == "channel-up"; !s.ChannelKey(up) {
					s.RemoteAction(map[bool]string{true: "right", false: "left"}[up])
				}
			case req.Repeat:
				s.RemoteRepeat(req.Action)
			default:
				// A button of the TV's remote: the TV shows the Pi.
				if d.PretendTV != nil {
					d.PretendTV.Here()
				}
				s.RemoteAction(req.Action)
			}
			w.WriteHeader(http.StatusNoContent)
		})
	}
	if d.TestHooks {
		// Photos that have "just arrived", for the end-to-end tests.
		s.mux.HandleFunc("POST /api/test/new-photos", func(w http.ResponseWriter, r *http.Request) {
			n, _ := strconv.Atoi(r.URL.Query().Get("n"))
			if s.photos != nil {
				s.photos.MarkNew(n)
			}
			w.WriteHeader(http.StatusNoContent)
		})
		// What the TV was told, for the end-to-end tests.
		s.mux.HandleFunc("GET /api/test/tv", func(w http.ResponseWriter, _ *http.Request) {
			if d.PretendTV != nil {
				fmt.Fprint(w, d.PretendTV.Did())
			}
		})
		// What the Pi was asked to do with its power, for the end-to-end tests.
		s.mux.HandleFunc("GET /api/test/power", func(w http.ResponseWriter, _ *http.Request) {
			if m, ok := s.power.(*power.Mock); ok {
				fmt.Fprint(w, m.Done())
			}
		})
		// Back held on the remote while an app is open.
		s.mux.HandleFunc("POST /api/test/leave", func(w http.ResponseWriter, r *http.Request) {
			if err := s.apps.Leave(r.Context()); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		})
		// Music starting and stopping, for the end-to-end tests.
		// Development: places are "found" without asking the weather service.
		s.weatherLookup = func(_ context.Context, location string) (string, error) {
			if strings.EqualFold(location, "nowhere") {
				return "", errors.New("no place of that name was found")
			}
			return location + ", Sampleland", nil
		}
		s.stopLookup = func(_ context.Context, stop string) (string, error) {
			if strings.EqualFold(stop, "nowhere") {
				return "", errors.New("the timetable knows no stop called \"nowhere\"; it covers Switzerland")
			}
			return "Sampleville, " + stop, nil
		}
		s.mux.HandleFunc("POST /api/test/playing", func(w http.ResponseWriter, r *http.Request) {
			var track *playing.Track
			mock, ok := s.player.(*playing.Mock)
			if both, wrapped := s.player.(receivers.Both); wrapped {
				// Behind what phones play is the pretend player of the Pi.
				mock, ok = both.Others.(*playing.Mock)
			}
			if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&track); err != nil || !ok {
				http.Error(w, "bad request", http.StatusBadRequest)
				return
			}
			mock.Set(track)
			w.WriteHeader(http.StatusNoContent)
		})
		// Headphones being switched on and off, for the end-to-end tests.
		s.mux.HandleFunc("POST /api/test/headphones", func(w http.ResponseWriter, r *http.Request) {
			var req struct {
				Connected bool `json:"connected"`
			}
			mock, ok := s.sound.(*sound.Mock)
			if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil || !ok {
				http.Error(w, "bad request", http.StatusBadRequest)
				return
			}
			if req.Connected {
				mock.Connect(sound.Speaker)
			} else {
				mock.Disconnect(sound.Speaker.ID)
			}
			w.WriteHeader(http.StatusNoContent)
		})
	}
	s.mux.HandleFunc("GET /api/kiosk", s.handleKioskStatus)
	s.mux.HandleFunc("POST /api/kiosk", s.handleKioskControl)
	am.OnChange(func(st apps.Status) { s.hub.broadcast("apps", st) })
	s.mux.HandleFunc("GET /api/apps", s.handleApps)
	s.mux.HandleFunc("POST /api/apps/start", s.handleAppStart)
	s.mux.HandleFunc("POST /api/apps/stop", s.handleAppStop)
	s.mux.HandleFunc("POST "+apps.LeavePath, s.handleAppLeave)
	s.mux.HandleFunc("POST /api/apps/order", s.handleAppOrder)
	s.mux.HandleFunc("GET /api/apps/{id}/icon", s.handleAppIcon)
	s.mux.HandleFunc("GET /api/presets/{id}/icon", s.handlePresetIcon)
	s.mux.HandleFunc("GET /api/speakers", s.handleSpeakers)
	s.mux.HandleFunc("GET /api/hearth", s.handleHearth)
	s.mux.HandleFunc("POST /api/hearth/quiz", s.handleHearthQuiz)
	s.mux.HandleFunc("POST /api/settings/test-hearth", s.handleTestHearth)
	s.mux.HandleFunc("GET /api/hearth/pair", s.handleHearthPairCode)
	s.mux.HandleFunc("POST /api/hearth/pair", s.handleHearthPair)
	s.mux.HandleFunc("GET /api/pihole", s.handlePihole)
	s.mux.HandleFunc("POST /api/pihole/blocking", s.handlePiholeBlocking)
	s.mux.HandleFunc("POST /api/settings/test-pihole", s.handleTestPihole)
	s.mux.HandleFunc("POST /api/setup/done", s.handleSetupDone)
	s.mux.HandleFunc("GET /setup", s.servePage("setup.html"))
	if ps != nil {
		ps.OnChange(func(st photos.Status) { s.hub.broadcast("photos", st) })
	}
	s.mux.HandleFunc("GET /api/photos", s.handlePhotos)
	s.mux.HandleFunc("GET /api/photos/folders", s.handlePhotoFolders)
	s.mux.HandleFunc("PUT /api/photos/selection", s.handlePhotoSelection)
	s.mux.HandleFunc("GET /api/photos/playlist", s.handlePhotoPlaylist)
	s.mux.HandleFunc("GET /videos/{key}", s.handleVideo)
	s.mux.HandleFunc("POST /api/photos/unplayable", s.handleUnplayable)
	s.mux.HandleFunc("POST /api/photos/hide", s.handlePhotoHide)
	s.mux.HandleFunc("POST /api/photos/unhide", s.handlePhotoUnhide)
	s.mux.HandleFunc("POST /api/photos/seen-new", s.handlePhotoSeenNew)
	s.mux.HandleFunc("POST /api/photos/interval", s.handlePhotoInterval)
	s.mux.HandleFunc("POST /api/tiles/hidden", s.handleTileHidden)
	s.mux.HandleFunc("POST /api/apps/remove", s.handleAppRemove)
	s.mux.HandleFunc("POST /api/diagnostics", s.handleDiagnostics)
	s.mux.HandleFunc("POST /api/photos/favourite", s.handlePhotoFavourite)
	s.mux.HandleFunc("POST /api/photos/only-favourites", s.handlePhotoOnlyFavourites)
	s.mux.HandleFunc("GET /api/photos/info", s.handlePhotoInfo)
	s.mux.HandleFunc("GET /api/photos/places", s.handlePhotoPlaces)
	s.mux.HandleFunc("GET /api/photos/trips", s.handlePhotoTrips)
	s.mux.HandleFunc("GET /api/photos/quiz", s.handlePhotoQuiz)
	s.mux.HandleFunc("GET /api/map/{z}/{x}/{y}", s.handleMapTile)
	s.mux.HandleFunc("GET /photos/{key}", s.handlePhotoImage)
	s.mux.HandleFunc("GET /photos", s.servePage("photos.html"))
	wasAsleep := false
	d.TV.OnChange(func(st tv.Status) {
		s.hub.broadcast("tv", st)
		// The TV has gone off: controllers and headphones need not stay on.
		if st.Asleep && !wasAsleep {
			go s.disconnectForTheNight()
		}
		wasAsleep = st.Asleep
	})
	s.mux.HandleFunc("GET /api/remote", s.handleRemoteInfo)
	s.mux.HandleFunc("POST /api/pointer", s.handlePointer)
	s.mux.HandleFunc("POST /api/type", s.handleType)
	s.mux.HandleFunc("POST /api/tv", s.handleTVPower)
	s.mux.HandleFunc("POST /api/tv/sleep", s.handleTVSleep)
	s.mux.HandleFunc("POST /api/tv/input", s.handleTVInput)
	s.mux.HandleFunc("POST /api/tv/devices", s.handleTVDevices)
	s.mux.HandleFunc("GET /api/radio/search", s.handleRadioSearch)
	s.photoState = d.PhotoStatePath
	s.mux.HandleFunc("POST /api/settings/backup", s.handleBackup)
	s.mux.HandleFunc("POST /api/settings/restore", s.handleRestore)
	s.mux.HandleFunc("GET /api/settings", s.handleSettings)
	s.mux.HandleFunc("PUT /api/settings", s.handleSettingsSave)
	s.mux.HandleFunc("POST /api/settings/test-synology", s.handleTestSynology)
	s.mux.HandleFunc("POST /api/settings/test-immich", s.handleTestImmich)
	s.mux.HandleFunc("POST /api/settings/test-share", s.handleTestShare)
	s.mux.HandleFunc("POST /api/settings/test-weather", s.handleTestWeather)
	s.mux.HandleFunc("POST /api/settings/test-departures", s.handleTestDepartures)
	s.mux.HandleFunc("POST /api/settings/test-calendar", s.handleTestCalendar)
	s.mux.HandleFunc("POST /api/settings/home-entities", s.handleHomeEntities)
	s.mux.HandleFunc("POST /api/home/activate", s.handleHomeActivate)
	s.updater = d.Updater
	s.remote, s.problems, s.bluetooth, s.sound, s.watchdog = d.Remote, d.Problems, d.Bluetooth, d.Sound, d.Watchdog
	s.maps = d.Maps
	s.videos = d.Videos
	s.radar = d.Radar
	s.art = d.Art
	if s.art != nil {
		s.art.OnChange(func(st photos.Status) { s.hub.broadcast("art", st) })
		s.artOn.Store(s.settings != nil && s.settings.ArtMode())
		s.mux.HandleFunc("POST /api/art/mode", s.handleArtMode)
		s.mux.HandleFunc("GET /api/art/playlist", func(w http.ResponseWriter, r *http.Request) { s.playlist(w, r, s.art) })
		s.mux.HandleFunc("GET /art/{key}", func(w http.ResponseWriter, r *http.Request) { s.image(w, r, s.art) })
	}
	s.mux.HandleFunc("GET /api/radar", s.handleRadarFrames)
	s.mux.HandleFunc("GET /api/radar/{time}/{z}/{x}/{y}", s.handleRadarTile)
	s.mux.HandleFunc("GET /api/videos", s.handleVideos)
	s.mux.HandleFunc("GET /api/videos/cover", s.handleVideoCover)
	s.mux.HandleFunc("POST /api/videos/play", s.handleVideoPlay)
	s.mux.HandleFunc("GET /api/videos/stream/{token}/{name}", s.handleVideoStream)
	s.ownNames = namesOfThisPi(cfg.Server.Names)
	s.volumeSteps = make(chan int, 1)
	s.dev = d.TestHooks
	s.player, s.games, s.power = d.Playing, d.Games, d.Power
	s.mux.HandleFunc("GET /api/update", s.handleUpdate)
	s.mux.HandleFunc("POST /api/update/check", s.handleUpdate)
	s.mux.HandleFunc("POST /api/update/install", s.handleUpdateInstall)
	s.mux.HandleFunc("GET /settings", s.servePage("settings.html"))
	s.mux.HandleFunc("GET /remote", s.servePage("remote.html"))
	s.mux.HandleFunc("GET /remote/", s.servePage("remote.html"))
	s.mux.Handle("GET /", http.FileServerFS(static))
	return s
}

// ErrRestart is returned by Run when the backend should start again to apply
// saved settings.
var ErrRestart = errors.New("restart requested")

// requestRestart makes Run return ErrRestart.
func (s *Server) requestRestart() {
	s.restartOne.Do(func() { close(s.restart) })
}

// Run starts the provider runner and serves HTTP until ctx is cancelled.
func (s *Server) Run(ctx context.Context) error {
	go s.runner.Run(ctx)
	go s.apps.Run(ctx)
	go s.tv.Run(ctx)
	go s.watchBatteries(ctx, 2*time.Minute)
	go s.followSound(ctx)
	if s.photos != nil {
		go s.photos.Run(ctx)
	}
	s.runCtx = ctx
	if s.art != nil && s.artOn.Load() {
		s.startArt()
	}

	srv := &http.Server{
		Addr:              s.cfg.Server.Listen,
		Handler:           s.withLogging(s.guarded(s.mux)),
		ReadHeaderTimeout: 5 * time.Second,
		// Requests end when the server is asked to stop. Without this the
		// dashboard's open event stream would hold up every restart.
		BaseContext: func(net.Listener) context.Context { return ctx },
	}
	ln, wanted, port, err := listen(s.cfg.Server.Listen)
	if err != nil {
		return err
	}
	s.log.Info("listening", "addr", ln.Addr().String())
	s.port.Store(int32(port)) //nolint:gosec // a port number
	if port != wanted {
		s.log.Warn("the configured port is used by another program; using the next free one", "configured", wanted, "using", port)
		// Remember the port, so PiDash goes straight to it from now on and
		// this is said once, not on every start.
		host, _, _ := net.SplitHostPort(s.cfg.Server.Listen)
		remembered := s.settings != nil && s.settings.RememberPort(s.baseListen, net.JoinHostPort(host, strconv.Itoa(port))) == nil
		msg := fmt.Sprintf("Port %d is used by another program on this Pi, so PiDash now uses port %d. The phone remote is at port %d.", wanted, port, port)
		if !remembered {
			msg += fmt.Sprintf(" To keep it there, set listen = \":%d\" under [server] in config.toml.", port)
		}
		s.addNotice(msg)
	}
	// Tell the launcher where the dashboard really is.
	if err := writeURLFile(s.urlFile, port); err != nil {
		s.log.Warn("could not record the dashboard address", "file", s.urlFile, "err", err)
	} else if s.urlFile != "" {
		defer os.Remove(s.urlFile)
	}

	errc := make(chan error, 1)
	go func() { errc <- srv.Serve(ln) }()

	select {
	case <-s.restart:
		// Saved settings are applied by starting afresh.
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
		return ErrRestart
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		return srv.Shutdown(shutdownCtx)
	case err := <-errc:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	}
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, map[string]any{"ok": true, "clients": s.hub.count(), "version": s.version})
}

func (s *Server) addNotice(text string) {
	s.noticeMu.Lock()
	s.notices = append(s.notices, text)
	s.noticeMu.Unlock()
}

// clientConfig is what the dashboard needs to know about the settings.
func (s *Server) clientConfig() config.Client {
	c := s.cfg.ForClient()
	// What was changed from the TV since this program started.
	s.liveMu.Lock()
	if s.liveHidden != nil {
		c.Display.HiddenTiles = append([]string{}, *s.liveHidden...)
	}
	s.liveMu.Unlock()
	if c.Display.HiddenTiles == nil {
		c.Display.HiddenTiles = []string{}
	}
	c.Art, c.ArtOn = s.art != nil, s.art != nil && s.artOn.Load()
	c.WhatsNew = whatsNew
	c.Radar = c.Radar && s.radar != nil
	c.Version = s.version
	c.Standalone = s.standalone
	c.Setup = s.firstStart && s.settings != nil && !s.settings.SetupDone()
	c.Started = s.started
	s.noticeMu.Lock()
	c.Notices = append([]string{}, s.notices...)
	s.noticeMu.Unlock()
	return c
}

func (s *Server) handleConfig(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, s.clientConfig())
}

func (s *Server) handleState(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, s.runner.Snapshot())
}

// inputRequest is the body of POST /api/input.
type inputRequest struct {
	Action string `json:"action"`
	// Text is optional free text, e.g. typed on the phone remote.
	Text string `json:"text,omitempty"`
}

// inputEvent is what the dashboard receives on the SSE stream.
type inputEvent struct {
	Action string `json:"action"`
	Text   string `json:"text,omitempty"`
	Source string `json:"source"`
	// Repeat marks a direction sent again because its button is being held.
	Repeat bool `json:"repeat,omitempty"`
	// Pad says the press came from a game controller, and whose buttons it
	// has: "playstation", "xbox", "nintendo" or "generic".
	Pad string `json:"pad,omitempty"`
}

// handleAlive is the dashboard on the TV saying that it is still running,
// which it does every few seconds. Only the browser on the Pi itself counts:
// a phone that has the dashboard open says nothing about the TV.
func (s *Server) handleAlive(w http.ResponseWriter, r *http.Request) {
	// The page also says when something is playing that nobody presses
	// buttons for (the radio): the TV is then in use.
	var req struct {
		Playing bool `json:"playing"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 256)).Decode(&req) == nil && req.Playing && s.tv != nil {
		s.tv.NoteActivity()
	}
	if s.watchdog != nil {
		if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
			if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
				s.watchdog.Beat()
			}
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// RemoteAction delivers a button press read directly from the TV remote to
// the dashboard. The dashboard drops it if the browser reported the same
// press itself.
func (s *Server) RemoteAction(action string) {
	s.hub.broadcast("input", inputEvent{Action: action, Source: "evdev"})
}

// RemoteRepeat delivers a direction again while its button is held.
func (s *Server) RemoteRepeat(action string) {
	s.hub.broadcast("input", inputEvent{Action: action, Source: "evdev", Repeat: true})
}

func (s *Server) handleInput(w http.ResponseWriter, r *http.Request) {
	var req inputRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if s.tv != nil {
		s.tv.NoteActivity() // a button, wherever it was pressed
	}
	req.Action = strings.ToLower(strings.TrimSpace(req.Action))
	if req.Action == "" || len(req.Action) > 32 {
		http.Error(w, "missing action", http.StatusBadRequest)
		return
	}
	if len(req.Text) > 512 {
		http.Error(w, "text too long", http.StatusBadRequest)
		return
	}
	// While an app has the screen the dashboard cannot act on the phone's
	// buttons, so they are pressed as real keys instead and reach the app.
	if s.apps.Status().Running != "" && s.input.Status().Available {
		if !s.pin.allow(w, r) {
			return
		}
		if s.input.Action(req.Action) {
			w.WriteHeader(http.StatusNoContent)
			return
		}
	}
	s.hub.broadcast("input", inputEvent{Action: req.Action, Text: req.Text, Source: "remote"})
	w.WriteHeader(http.StatusNoContent)
}

// kioskStatus is the response of GET and POST /api/kiosk.
type kioskStatus struct {
	// Available is false when kiosk control is disabled in the config.
	Available bool `json:"available"`
	// Active is true while the dashboard is showing on the TV.
	Active bool `json:"active"`
}

func (s *Server) handleKioskStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, kioskStatus{Available: s.kiosk.Available(), Active: s.kiosk.Active(r.Context())})
}

// handleKioskControl starts ("start") or stops ("stop") the fullscreen browser.
func (s *Server) handleKioskControl(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Action string `json:"action"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	var err error
	active := false
	switch req.Action {
	case "start":
		err, active = s.kiosk.Start(r.Context()), true
		if err == nil && s.tv != nil {
			// Somebody asked for the dashboard on the TV: that TV may be
			// switched on for it. Starting by itself no longer does that.
			go func() {
				ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
				defer cancel()
				if err := s.tv.SetPower(ctx, true); err != nil {
					s.log.Debug("show on TV: switching the TV on", "err", err)
				}
			}()
		}
	case "stop":
		err = s.kiosk.Stop(r.Context())
	default:
		http.Error(w, `action must be "start" or "stop"`, http.StatusBadRequest)
		return
	}
	switch {
	case errors.Is(err, kiosk.ErrUnavailable):
		http.Error(w, err.Error(), http.StatusNotImplemented)
		return
	case err != nil:
		s.log.Error("kiosk control", "err", err)
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	// The unit starts asynchronously, so report the requested state.
	writeJSON(w, kioskStatus{Available: true, Active: active})
}

func (s *Server) handleApps(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, s.apps.Status())
}

// handleAppStart launches an app: POST /api/apps/start {"id":"moonlight"}.
func (s *Server) handleAppStart(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	// A game on a PC that is asleep: wake the PC first, and say so on the TV.
	if s.games != nil {
		err := s.games.Prepare(r.Context(), req.ID, func(pc string) {
			s.hub.broadcast("waking", struct {
				Name string `json:"name"`
			}{pc})
		})
		if err != nil {
			s.log.Warn("game start: the PC did not wake up", "game", req.ID, "err", err)
			http.Error(w, err.Error(), http.StatusGatewayTimeout)
			return
		}
	}
	err := s.apps.Start(r.Context(), req.ID)
	switch {
	case errors.Is(err, apps.ErrUnknownApp):
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	case errors.Is(err, apps.ErrConsoleNotReady):
		http.Error(w, err.Error(), http.StatusPreconditionFailed)
		return
	case err != nil:
		s.log.Error("app start", "app", req.ID, "err", err)
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if s.games != nil {
		// The game played last comes first in the row from now on.
		s.games.Played(req.ID)
	}
	writeJSON(w, s.apps.Status())
}

// handleAppOrder saves a new order of the app row, after a tile was moved
// with the TV remote. It changes the settings, so it needs the settings PIN
// when there is one.
func (s *Server) handleAppOrder(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req struct {
		IDs []string `json:"ids"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	// The same apps in another order, or nothing is changed.
	// Game tiles are not among the apps a person arranges.
	var now []apps.Info
	for _, a := range s.apps.Status().Apps {
		if !a.Game {
			now = append(now, a)
		}
	}
	have := map[string]bool{}
	for _, a := range now {
		have[a.ID] = true
	}
	for _, id := range req.IDs {
		if !have[id] {
			http.Error(w, settings.ErrOrder.Error(), http.StatusConflict)
			return
		}
		delete(have, id)
	}
	if len(req.IDs) != len(now) {
		http.Error(w, settings.ErrOrder.Error(), http.StatusConflict)
		return
	}
	if s.settings != nil {
		if err := s.settings.ReorderApps(req.IDs); err != nil {
			status := http.StatusInternalServerError
			if errors.Is(err, settings.ErrOrder) {
				status = http.StatusConflict
			}
			http.Error(w, err.Error(), status)
			return
		}
	}
	s.apps.Reorder(req.IDs)
	writeJSON(w, s.apps.Status())
}

// handleAppStop stops the running app, which brings the dashboard back.
func (s *Server) handleAppStop(w http.ResponseWriter, r *http.Request) {
	if err := s.apps.Stop(r.Context()); err != nil {
		s.log.Error("app stop", "err", err)
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, s.apps.Status())
}

// handleAppLeave returns to the dashboard as the remote's Back does: an app
// that plays in the background carries on behind it.
func (s *Server) handleAppLeave(w http.ResponseWriter, r *http.Request) {
	if err := s.apps.Leave(r.Context()); err != nil {
		s.log.Error("app leave", "err", err)
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, s.apps.Status())
}

func (s *Server) handleAppIcon(w http.ResponseWriter, r *http.Request) {
	icon, ok := s.apps.Icon(r.PathValue("id"))
	if !ok {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "max-age=3600")
	if icon.Data != nil {
		w.Header().Set("Content-Type", icon.ContentType)
		w.Write(icon.Data)
		return
	}
	http.ServeFile(w, r, icon.Path)
}

// handleSetupDone notes that the questions of the first start were answered
// or waved away, so that they are not asked again.
func (s *Server) handleSetupDone(w http.ResponseWriter, r *http.Request) {
	if s.settings == nil {
		http.Error(w, "settings cannot be saved here", http.StatusNotFound)
		return
	}
	if !s.pin.allow(w, r) {
		return
	}
	if err := s.settings.SetSetupDone(); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleSpeakers says how the Pi is doing as a speaker for phones: which of
// the two kinds are switched on, installed and running.
func (s *Server) handleSpeakers(w http.ResponseWriter, _ *http.Request) {
	if s.speakers == nil {
		http.Error(w, "not available here", http.StatusNotFound)
		return
	}
	writeJSON(w, s.speakers.Status())
}

// handlePresetIcon serves the picture of a ready-made app that is offered
// on the settings page, whether or not it is among the apps yet.
func (s *Server) handlePresetIcon(w http.ResponseWriter, r *http.Request) {
	for _, p := range settings.Presets {
		if p.ID != r.PathValue("id") {
			continue
		}
		app := p.App
		app.ID = p.ID
		icon, ok := apps.DefaultIconFinder().Resolve(app)
		if !ok {
			break
		}
		w.Header().Set("Cache-Control", "max-age=3600")
		if icon.Data != nil {
			w.Header().Set("Content-Type", icon.ContentType)
			_, _ = w.Write(icon.Data)
			return
		}
		http.ServeFile(w, r, icon.Path)
		return
	}
	http.NotFound(w, r)
}

// settingsInfo is what the settings page loads.
type settingsInfo struct {
	settings.View
	// ConsoleReady says whether programs that run outside the desktop can start.
	ConsoleReady bool `json:"consoleReady"`
	// PINRequired asks the page to send the PIN when saving.
	PINRequired bool   `json:"pinRequired"`
	Version     string `json:"version"`
	// KeyboardProblem explains why TV remote buttons cannot be passed to apps, if so.
	KeyboardProblem string `json:"keyboardProblem,omitempty"`
}

func (s *Server) handleSettings(w http.ResponseWriter, _ *http.Request) {
	if s.settings == nil {
		http.Error(w, "settings are not available", http.StatusNotFound)
		return
	}
	writeJSON(w, settingsInfo{
		View: s.settings.View(), ConsoleReady: s.apps.Status().ConsoleReady,
		PINRequired: s.pin.pin != "", Version: s.version, KeyboardProblem: s.input.KeyboardProblem(),
	})
}

// handleSettingsSave stores what the settings page sends and restarts the
// backend so it takes effect.
func (s *Server) handleSettingsSave(w http.ResponseWriter, r *http.Request) {
	if s.settings == nil {
		http.Error(w, "settings are not available", http.StatusNotFound)
		return
	}
	if !s.pin.allow(w, r) {
		return
	}
	var u settings.Update
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&u); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if err := s.settings.Save(u); err != nil {
		// The message says which value is wrong, in words meant for the page.
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}
	s.log.Info("settings saved; restarting to apply them")
	writeJSON(w, map[string]bool{"restarting": true})
	// Let the answer reach the page before the server goes away.
	time.AfterFunc(400*time.Millisecond, s.requestRestart)
}

// handleTestImmich tries the Immich server and key that are on the page.
func (s *Server) handleTestImmich(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req settings.Immich
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if req.APIKey == "" && s.settings != nil {
		req.APIKey = s.settings.ImmichKey(req.URL) // "unchanged", for the same server only
	}
	if strings.TrimSpace(req.URL) == "" || req.APIKey == "" {
		http.Error(w, "Enter the address and the API key first.", http.StatusUnprocessableEntity)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	who, err := photos.NewImmich(photos.ImmichOptions{URL: req.URL, APIKey: req.APIKey, InsecureTLS: req.InsecureTLS}).Check(ctx)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"ok": true, "user": who})
}

// handleTestShare tries the shared folder that is on the page.
func (s *Server) handleTestShare(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req settings.Share
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if req.Password == "" && s.settings != nil {
		req.Password = s.settings.SharePassword(req.Host, req.Username) // "unchanged", for the same computer and user only
	}
	if strings.TrimSpace(req.Host) == "" || strings.TrimSpace(req.Name) == "" {
		http.Error(w, "Enter the computer and the name of the share first.", http.StatusUnprocessableEntity)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	n, err := photos.NewShare(photos.ShareOptions{Host: req.Host, Name: req.Name, Folder: req.Folder, Username: req.Username, Password: req.Password}).Check(ctx)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"ok": true, "entries": n})
}

// handleTestSynology tries to sign in to the NAS with the values on the page.
func (s *Server) handleTestSynology(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req struct {
		settings.Synology
		// OTP is a code of 2-step verification, for the one sign-in that
		// makes PiDash a trusted device of the NAS.
		OTP string `json:"otp"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	device := ""
	if s.settings != nil {
		if req.Password == "" {
			req.Password = s.settings.SynologyPassword(req.URL, req.Username) // "unchanged", for the same NAS and user only
		}
		device = s.settings.SynologyDevice(req.URL, req.Username)
	}
	if strings.TrimSpace(req.URL) == "" || req.Username == "" || req.Password == "" {
		http.Error(w, "Enter the address, user name and password first.", http.StatusUnprocessableEntity)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	nas := photos.NewSynology(photos.SynologyOptions{URL: strings.TrimSpace(req.URL), Username: req.Username, Password: req.Password, InsecureTLS: req.InsecureTLS,
		DeviceID: device, OTP: req.OTP})
	libs, err := nas.Folders(ctx, "")
	if err != nil {
		code := http.StatusBadGateway
		if errors.Is(err, photos.ErrTwoStep) {
			code = http.StatusPreconditionFailed // the page then asks for a code
		}
		http.Error(w, err.Error(), code)
		return
	}
	// Signed in with a code: the NAS now knows PiDash as a trusted device,
	// and the token that says so is kept for this NAS and user.
	trusted := nas.DeviceID() != ""
	if got := nas.DeviceID(); got != "" && got != device && s.settings != nil {
		if err := s.settings.TrustNAS(strings.TrimSpace(req.URL), req.Username, got); err != nil {
			http.Error(w, "signed in, but the NAS's trust could not be kept: "+err.Error(), http.StatusInternalServerError)
			return
		}
		s.log.Info("the NAS now knows PiDash as a trusted device (2-step verification)", "nas", strings.TrimSpace(req.URL))
	}
	names := make([]string, 0, len(libs))
	for _, l := range libs {
		names = append(names, l.Name)
	}
	writeJSON(w, map[string]any{"ok": true, "libraries": names, "trusted": trusted})
}

// handleUpdate reports the installed and the newest version; as a POST it
// looks for a new one first.
func (s *Server) handleUpdate(w http.ResponseWriter, r *http.Request) {
	if s.updater == nil {
		http.Error(w, "updates are not available", http.StatusNotFound)
		return
	}
	if r.Method == http.MethodPost {
		ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
		defer cancel()
		st, _ := s.updater.Check(ctx) // a failure is part of the status
		writeJSON(w, st)
		return
	}
	writeJSON(w, s.updater.Status())
}

// handleUpdateInstall installs the newest release now.
func (s *Server) handleUpdateInstall(w http.ResponseWriter, r *http.Request) {
	if s.updater == nil {
		http.Error(w, "updates are not available", http.StatusNotFound)
		return
	}
	if !s.pin.allow(w, r) {
		return
	}
	if s.apps.Status().Running != "" {
		http.Error(w, "Close the open app first; the update restarts PiDash.", http.StatusConflict)
		return
	}
	if err := s.updater.Install(); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, s.updater.Status())
}

// handleHomeEntities connects to Home Assistant and lists what can be shown
// as a tile, for the settings page. An empty token means the stored one.
func (s *Server) handleHomeEntities(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req struct {
		URL   string `json:"url"`
		Token string `json:"token"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(req.Token) == "" {
		// The stored one, for the Home Assistant it was stored for only.
		if s.settings != nil {
			req.Token = s.settings.HomeToken(req.URL)
		} else if strings.TrimRight(strings.TrimSpace(req.URL), "/") == strings.TrimRight(s.cfg.Home.URL, "/") {
			req.Token = s.cfg.Home.Token
		}
	}
	if strings.TrimSpace(req.URL) == "" || req.Token == "" {
		http.Error(w, "Enter the address and the access token first.", http.StatusUnprocessableEntity)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	entities, err := hass.New(req.URL, req.Token).All(ctx)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"entities": entities})
}

// handleHomeActivate switches one of the configured Home Assistant tiles.
// Only what was put on the app row can be switched from here.
func (s *Server) handleHomeActivate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if !s.cfg.Home.Enabled() || !slices.Contains(s.cfg.Home.Entities, req.ID) {
		http.Error(w, "this is not one of the tiles", http.StatusNotFound)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	err := hass.New(s.cfg.Home.URL, s.cfg.Home.Token).Activate(ctx, req.ID)
	switch {
	case errors.Is(err, hass.ErrNoAction):
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	case err != nil:
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	// Show the new state without waiting for the next regular look; Home
	// Assistant needs a moment before it reports it.
	go func() {
		time.Sleep(600 * time.Millisecond)
		rctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		s.runner.Refresh(rctx, "home")
	}()
	w.WriteHeader(http.StatusNoContent)
}

// handleTestCalendar reads a calendar link, to confirm it before saving.
func (s *Server) handleTestCalendar(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req struct {
		URL string `json:"url"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil || strings.TrimSpace(req.URL) == "" {
		http.Error(w, "Enter the calendar's link first.", http.StatusUnprocessableEntity)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	days := s.cfg.Calendar.Days
	if days <= 0 {
		days = 14
	}
	n, err := calendar.New(calendar.Options{Days: days}).Count(ctx, req.URL)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"ok": true, "events": n, "days": days})
}

// handleTestDepartures looks a stop up in the timetable, to confirm it
// before saving: the answer is its name as the timetable has it.
func (s *Server) handleTestDepartures(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req struct {
		Stop string `json:"stop"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil || strings.TrimSpace(req.Stop) == "" {
		http.Error(w, "Enter the name of a stop first.", http.StatusUnprocessableEntity)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	lookup := s.stopLookup
	if lookup == nil {
		lookup = departures.New(departures.Options{URL: s.cfg.Departures.URL, Agent: "PiDash/" + s.version}).Lookup
	}
	name, err := lookup(ctx, strings.TrimSpace(req.Stop))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"ok": true, "stop": name})
}

// handleTestWeather looks a place name up, to confirm it before saving.
func (s *Server) handleTestWeather(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req struct {
		Location string `json:"location"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil || strings.TrimSpace(req.Location) == "" {
		http.Error(w, "Enter a place first.", http.StatusUnprocessableEntity)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	lookup := s.weatherLookup
	if lookup == nil {
		lookup = weather.Lookup
	}
	label, err := lookup(ctx, strings.TrimSpace(req.Location))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"ok": true, "place": label})
}

// remoteInfo tells the phone remote which extra controls to show.
type remoteInfo struct {
	Input   input.Status `json:"input"`
	TV      tv.Status    `json:"tv"`
	Version string       `json:"version"`
}

func (s *Server) handleRemoteInfo(w http.ResponseWriter, _ *http.Request) {
	in := s.input.Status()
	in.PINRequired = in.Enabled && s.pin.pin != ""
	writeJSON(w, remoteInfo{Input: in, TV: s.tv.Status(), Version: s.version})
}

// inputError maps problems of the phone's mouse and keyboard to HTTP.
func (s *Server) inputError(w http.ResponseWriter, err error) {
	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, input.ErrDisabled):
		http.Error(w, err.Error(), http.StatusForbidden)
	default:
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
	}
}

// handlePointer moves the pointer, scrolls and clicks. The phone sends the
// movement it collected since its previous request.
func (s *Server) handlePointer(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req struct {
		DX, DY           int
		ScrollX, ScrollY int
		Click            string
		// Button and Down press or release a button, for dragging.
		Button string
		Down   *bool
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	var err error
	if req.DX != 0 || req.DY != 0 {
		err = s.input.Move(req.DX, req.DY)
	}
	if err == nil && (req.ScrollX != 0 || req.ScrollY != 0) {
		err = s.input.Scroll(req.ScrollX, req.ScrollY)
	}
	if err == nil && req.Button != "" && req.Down != nil {
		err = s.input.Button(req.Button, *req.Down)
	}
	if err == nil && req.Click != "" {
		err = s.input.Click(req.Click)
	}
	s.inputError(w, err)
}

// handleType types text, or presses one named key, in the focused app.
func (s *Server) handleType(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req struct {
		Text string `json:"text"`
		Key  string `json:"key"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if req.Key != "" {
		s.inputError(w, s.input.Key(req.Key))
		return
	}
	s.inputError(w, s.input.Type(r.Context(), req.Text))
}

// backup is the content of a backup file.
type backup struct {
	// PiDash marks the file, so that some other JSON file is not mistaken for one.
	PiDash   string        `json:"pidash"`
	Version  string        `json:"version"`
	Settings settings.File `json:"settings"`
	Photos   *photos.State `json:"photos,omitempty"`
}

// handleBackup returns everything set up on the settings page as one file.
// It contains the passwords and links stored on the Pi, so it asks for the
// PIN when there is one. A POST, so that the PIN can be sent along.
func (s *Server) handleBackup(w http.ResponseWriter, r *http.Request) {
	if s.settings == nil {
		http.Error(w, "settings are not available", http.StatusNotFound)
		return
	}
	if !s.pin.allow(w, r) || !s.codeFromTheTV(w, r) {
		return
	}
	b := backup{PiDash: "backup", Version: s.version, Settings: s.settings.Export()}
	if s.photos != nil {
		st := s.photos.Export()
		b.Photos = &st
	}
	w.Header().Set("Content-Disposition", `attachment; filename="pidash-backup.json"`)
	writeJSON(w, b)
}

// handleRestore replaces the settings with those of a backup file and
// restarts to apply them.
func (s *Server) handleRestore(w http.ResponseWriter, r *http.Request) {
	if s.settings == nil {
		http.Error(w, "settings are not available", http.StatusNotFound)
		return
	}
	if !s.pin.allow(w, r) {
		return
	}
	var b backup
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20)).Decode(&b); err != nil || b.PiDash != "backup" {
		http.Error(w, "This is not a PiDash backup file.", http.StatusUnprocessableEntity)
		return
	}
	if err := s.settings.Import(b.Settings); err != nil {
		http.Error(w, "The backup does not fit this Pi: "+err.Error(), http.StatusUnprocessableEntity)
		return
	}
	if b.Photos != nil {
		if err := photos.WriteState(s.photoState, *b.Photos); err != nil {
			s.log.Warn("restoring the photo selection", "err", err)
		}
	}
	w.WriteHeader(http.StatusNoContent)
	// Let the answer reach the page before restarting.
	time.AfterFunc(400*time.Millisecond, s.requestRestart)
}

// handleRadioSearch looks radio stations up by name, for the settings page.
func (s *Server) handleRadioSearch(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()
	stations, err := radio.Search(ctx, r.URL.Query().Get("q"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"stations": stations})
}

// handleTVSleep sets the sleep timer: POST /api/tv/sleep {"minutes":60}; 0 cancels.
func (s *Server) handleTVSleep(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Minutes int `json:"minutes"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil || req.Minutes < 0 || req.Minutes > 600 {
		http.Error(w, "minutes must be between 0 and 600", http.StatusBadRequest)
		return
	}
	writeJSON(w, s.tv.SetSleep(req.Minutes))
}

// handleTVPower switches the TV on or off: POST /api/tv {"power":"off"}.
func (s *Server) handleTVPower(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Power string `json:"power"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil || (req.Power != "on" && req.Power != "off") {
		http.Error(w, `power must be "on" or "off"`, http.StatusBadRequest)
		return
	}
	if err := s.tv.SetPower(r.Context(), req.Power == "on"); err != nil {
		s.log.Warn("tv power", "power", req.Power, "err", err)
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, s.tv.Status())
}

func (s *Server) photoStatus() photos.Status {
	if s.photos == nil {
		return photos.Status{Selection: photos.Selection{Folders: []photos.Folder{}}}
	}
	return s.photos.Status()
}

func (s *Server) handlePhotos(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, s.photoStatus())
}

// handlePhotoFolders lists the folders inside ?parent= for the folder picker.
func (s *Server) handlePhotoFolders(w http.ResponseWriter, r *http.Request) {
	if s.photos == nil {
		http.Error(w, "no photo source is configured", http.StatusNotFound)
		return
	}
	folders, err := s.photos.Folders(r.Context(), r.URL.Query().Get("parent"))
	if err != nil {
		// The message is written for people: it says what is wrong with the NAS connection.
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"folders": folders})
}

// handlePhotoSelection saves which folders the background uses.
func (s *Server) handlePhotoSelection(w http.ResponseWriter, r *http.Request) {
	if s.photos == nil {
		http.Error(w, "no photo source is configured", http.StatusNotFound)
		return
	}
	var sel photos.Selection
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&sel); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if err := s.photos.SetSelection(sel); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, s.photos.Status())
}

// handleVideo serves a video clip of the slideshow. The browser asks for it
// in parts, which http.ServeFile takes care of.
func (s *Server) handleVideo(w http.ResponseWriter, r *http.Request) {
	if s.photos == nil {
		http.NotFound(w, r)
		return
	}
	path, name, err := s.photos.Video(r.Context(), r.PathValue("key"))
	switch {
	case errors.Is(err, photos.ErrNotFound):
		http.NotFound(w, r)
		return
	case err != nil:
		s.log.Warn("video", "err", err)
		http.Error(w, "the video is not available", http.StatusBadGateway)
		return
	}
	// The cached copy has no file extension to tell its kind by.
	kind := "video/mp4"
	if strings.HasSuffix(strings.ToLower(name), ".webm") {
		kind = "video/webm"
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	http.ServeFile(w, r, path)
}

// handleUnplayable is told by the dashboard that a video clip did not play.
func (s *Server) handleUnplayable(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil || req.Key == "" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if s.photos != nil {
		s.photos.Unplayable(req.Key)
	}
	w.WriteHeader(http.StatusNoContent)
}

// handlePhotoHide takes photos out of the slideshow for good.
func (s *Server) handlePhotoHide(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Keys []string `json:"keys"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil || len(req.Keys) == 0 || len(req.Keys) > 4 {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if s.photos == nil {
		http.Error(w, "no photo source is set up", http.StatusNotFound)
		return
	}
	if err := s.photos.Hide(req.Keys...); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, s.photos.Status())
}

// handlePhotoSeenNew notes that the new photos were looked at.
func (s *Server) handlePhotoSeenNew(w http.ResponseWriter, _ *http.Request) {
	if s.photos == nil {
		http.Error(w, "no photo source is set up", http.StatusNotFound)
		return
	}
	s.photos.SeenNew()
	writeJSON(w, s.photos.Status())
}

// handlePhotoUnhide brings hidden photos back: the ones named ("keys"), for
// taking back a slip of the thumb, or all of them.
func (s *Server) handlePhotoUnhide(w http.ResponseWriter, r *http.Request) {
	if s.photos == nil {
		http.Error(w, "no photo source is set up", http.StatusNotFound)
		return
	}
	var req struct {
		Keys []string `json:"keys"`
	}
	_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req)
	if len(req.Keys) > 0 && len(req.Keys) <= 4 {
		if err := s.photos.Unhide(req.Keys...); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, s.photos.Status())
		return
	}
	if err := s.photos.ShowHidden(); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, s.photos.Status())
}

// playlistItem is one photo as the dashboard sees it.
type playlistItem struct {
	Key    string    `json:"key"`
	Name   string    `json:"name"`
	Folder string    `json:"folder"`
	Taken  time.Time `json:"taken"`
	Place  string    `json:"place,omitempty"`
	Video  bool      `json:"video,omitempty"`
	// Favourite says that every photo on the slide is a favourite.
	Favourite bool `json:"favourite,omitempty"`
	// Parts describes each of two photos shown side by side, left first, so
	// that the caption can speak for both. Absent for a single photo.
	Parts []playlistPart `json:"parts,omitempty"`
	// V changes when the photo is edited, so the browser does not show a stale copy.
	V string `json:"v"`
}

// playlistPart is one of two photos on a slide.
type playlistPart struct {
	Folder string    `json:"folder"`
	Taken  time.Time `json:"taken"`
	Place  string    `json:"place,omitempty"`
}

func (s *Server) handlePhotoPlaylist(w http.ResponseWriter, r *http.Request) {
	s.playlist(w, r, s.photos)
}

// playlist hands out what a slideshow shows next: that of the photos, or
// that of the paintings.
func (s *Server) playlist(w http.ResponseWriter, r *http.Request, svc *photos.Service) {
	out := struct {
		Version int            `json:"version"`
		Items   []playlistItem `json:"items"`
	}{Items: []playlistItem{}}
	if svc != nil {
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		if limit <= 0 || limit > 1000 {
			limit = 200
		}
		version, slides := svc.Slides(limit)
		if r.URL.Query().Get("new") != "" {
			// The photos that appeared lately, newest first.
			version, slides = svc.NewSlides(limit)
		} else if day, err := time.Parse("2006-01-02", r.URL.Query().Get("day")); err == nil {
			// "More from this day", in the order taken.
			version, slides = svc.SlidesTaken(day.Year(), day.Month(), day.Day(), limit)
		} else if year, err := strconv.Atoi(r.URL.Query().Get("year")); err == nil && year > 1900 {
			version, slides = svc.SlidesTaken(year, 0, 0, limit)
		} else if trip := r.URL.Query().Get("trip"); trip != "" {
			// The photos of one trip, in the order they were taken.
			version, slides = svc.SlidesOfTrip(trip, limit)
		} else if place := r.URL.Query().Get("place"); place != "" {
			// The photos taken at one place, the newest first.
			version, slides = svc.SlidesAt(place, limit)
		} else if folder := r.URL.Query().Get("folder"); folder != "" {
			// "More from this album": that folder's photos, in the order taken.
			version, slides = svc.SlidesFrom(folder, r.URL.Query().Get("after"), limit)
		}
		out.Version = version
		for _, slide := range slides {
			// A slide is one photo, or two upright ones side by side; the
			// caption comes from the first.
			first := slide.Items[0]
			name, versions, favourite := first.Name, "", true
			for i, it := range slide.Items {
				favourite = favourite && it.Favourite
				versions += it.Version + "|"
				if i > 0 {
					name += " + " + it.Name
				}
			}
			sum := sha1.Sum([]byte(versions + svc.Variant()))
			var parts []playlistPart
			if len(slide.Items) > 1 {
				for _, it := range slide.Items {
					parts = append(parts, playlistPart{Folder: it.Folder, Taken: it.Taken, Place: it.Place})
				}
			}
			out.Items = append(out.Items, playlistItem{Parts: parts, Key: slide.Key, Name: name, Folder: first.Folder, Taken: first.Taken, Place: first.Place, Video: first.Video, Favourite: favourite, V: hex.EncodeToString(sum[:4])})
		}
	}
	writeJSON(w, out)
}

// handlePhotoImage serves one photo as a ready-to-show 1920x1080 JPEG.
func (s *Server) handlePhotoImage(w http.ResponseWriter, r *http.Request) {
	s.image(w, r, s.photos)
}

func (s *Server) image(w http.ResponseWriter, r *http.Request, svc *photos.Service) {
	if svc == nil {
		http.NotFound(w, r)
		return
	}
	path, err := svc.Image(r.Context(), r.PathValue("key"))
	switch {
	case errors.Is(err, photos.ErrNotFound):
		http.NotFound(w, r)
		return
	case err != nil:
		s.log.Warn("photo", "key", r.PathValue("key"), "err", err)
		http.Error(w, "could not load this photo", http.StatusBadGateway)
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=86400")
	http.ServeFile(w, r, path)
}

// handleEvents streams config, current state and subsequent updates as SSE.
func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	// After the backend restarts (saved settings, an update) pages should be
	// back in touch within a second, not the browser's default three: until
	// then the TV remote's OK and Back do not reach them.
	fmt.Fprint(w, "retry: 800\n\n")

	ch := s.hub.subscribeFrom(fromThisPi(r))
	defer s.hub.unsubscribe(ch)

	write := func(name string, data []byte) error {
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", name, data); err != nil {
			return err
		}
		fl.Flush()
		return nil
	}
	send := func(name string, v any) error {
		b, err := json.Marshal(v)
		if err != nil {
			return err
		}
		return write(name, b)
	}

	// Initial burst: config, then the current state of every provider.
	if err := send("config", s.clientConfig()); err != nil {
		return
	}
	for _, e := range s.runner.Snapshot() {
		if err := send("state", e); err != nil {
			return
		}
	}
	if err := send("apps", s.apps.Status()); err != nil {
		return
	}
	if err := send("photos", s.photoStatus()); err != nil {
		return
	}
	if s.art != nil {
		if err := send("art", s.art.Status()); err != nil {
			return
		}
	}
	if err := send("tv", s.tv.Status()); err != nil {
		return
	}
	if s.player != nil {
		if err := send("playing", s.player.Current()); err != nil {
			return
		}
	}
	s.soundMu.Lock()
	outputs := s.lastSound
	s.soundMu.Unlock()
	if outputs != nil {
		if err := send("sound", outputs); err != nil {
			return
		}
	}

	ping := time.NewTicker(15 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case ev := <-ch:
			if err := write(ev.name, ev.data); err != nil {
				return
			}
		case <-ping.C:
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			fl.Flush()
		}
	}
}

// servePage serves a single file from the embedded frontend regardless of path,
// so that /remote shows remote.html.
func (s *Server) servePage(name string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		b, err := fs.ReadFile(s.static, name)
		if err != nil {
			http.Error(w, "frontend not built: run `make build-web`", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		w.Write(b)
	}
}

func (s *Server) withLogging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/events" || r.URL.Path == "/healthz" {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		next.ServeHTTP(w, r)
		s.log.Debug("http", "method", r.Method, "path", r.URL.Path, "dur", time.Since(start).Round(time.Millisecond))
	})
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-cache")
	_ = json.NewEncoder(w).Encode(v)
}
