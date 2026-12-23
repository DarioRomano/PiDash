// Package config loads and validates the PiDash configuration file.
package config

import (
	"fmt"
	"github.com/DarioRomano/PiDash/internal/maps"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/BurntSushi/toml"
)

// Config is the top-level configuration, mirrored by config.example.toml.
type Config struct {
	// Unknown are the keys of the settings file that this version does not
	// know. They are ignored, and said on the TV.
	Unknown   []string  `toml:"-" json:"-"`
	Server    Server    `toml:"server"`
	Display   Display   `toml:"display"`
	Input     Input     `toml:"input"`
	System    System    `toml:"system"`
	Kiosk     Kiosk     `toml:"kiosk"`
	Apps      []App     `toml:"apps"`
	Photos    Photos    `toml:"photos"`
	Weather   Weather   `toml:"weather"`
	Remote    Remote    `toml:"remote"`
	TV        TV        `toml:"tv"`
	Sound     Sound     `toml:"sound"`
	Wifi      Wifi      `toml:"guest_wifi"`
	Games     Games     `toml:"games"`
	Videos    Videos    `toml:"videos"`
	Bluetooth Bluetooth `toml:"bluetooth"`
	// Calendar shows the next events from calendars published as links.
	Calendar Calendar `toml:"calendar"`
	// Departures are the next trams, buses and trains from a stop nearby.
	Departures Departures `toml:"departures"`
	// Pihole is a Pi-hole whose day the TV shows.
	Pihole Pihole `toml:"pihole"`
	// Hearth is the household's Hearth server: its game, and the cats.
	Hearth Hearth `toml:"hearth"`
	// Home shows and switches devices of a Home Assistant installation.
	Home Home `toml:"homeassistant"`
	// Update controls automatic updates.
	Update Update `toml:"update"`
	// Radio lists internet radio stations, shown as tiles in the app row.
	Radio []RadioStation `toml:"radio"`
}

// RadioStation is one internet radio station.
type RadioStation struct {
	Name string `toml:"name" json:"name"`
	// URL is the address of the stream (MP3, AAC or Ogg).
	URL string `toml:"url" json:"url"`
}

// Calendar lists calendar links.
type Calendar struct {
	// URLs are iCalendar links (https:// or webcal://), as calendar programs
	// offer under "share" or "secret address".
	URLs []string `toml:"urls"`
	// Days is how far ahead events are shown.
	Days int `toml:"days"`
}

// Departures configures the next departures from a stop of public
// transport. The timetable is that of Switzerland (transport.opendata.ch).
type Departures struct {
	// Stop is the stop's name as the timetable has it, like "Zürich,
	// Bellevue", or its number there. Empty switches this off.
	Stop string `toml:"stop"`
	// Walk is how many minutes it takes to get to the stop: what leaves
	// sooner is not shown.
	Walk int `toml:"walk"`
	// URL replaces the timetable service, for a mirror or for tests.
	URL string `toml:"url"`
}

// Pihole is the connection to a Pi-hole (version 6 or newer), whose day
// the TV shows on a page of its own.
type Pihole struct {
	// URL is the address its web interface is opened with, without
	// "/admin": "http://127.0.0.1" for one on this Pi. Empty switches it off.
	URL string `toml:"url"`
	// Password is its password, or better an application password made for
	// PiDash (Pi-hole: Settings, Web interface / API). Empty where Pi-hole
	// asks for none.
	Password string `toml:"password"`
	// InsecureTLS accepts the certificate Pi-hole makes for itself.
	InsecureTLS bool `toml:"insecure_tls"`
	// HideLists leaves out the most blocked domains and the busiest devices.
	HideLists bool `toml:"hide_lists"`
}

// Enabled reports whether a Pi-hole is set up.
func (p Pihole) Enabled() bool { return p.URL != "" }

// Hearth is the connection to a Hearth server (the household's shopping
// lists and recipes), whose game the TV shows on a page of its own: the
// week's quests, who did what, and how the cats Haku and Milo are doing.
// Right answers in the photo quiz count towards the quests.
type Hearth struct {
	// URL is Hearth's address, as it is opened in a browser:
	// "http://192.168.1.20:8090". Empty switches it off.
	URL string `toml:"url"`
	// Key is the key for a TV, made in Hearth on the Household page
	// ("Show it on the TV"). It starts with "hd_".
	Key string `toml:"key"`
	// NoCats keeps Haku and Milo from wandering across the dashboard.
	NoCats bool `toml:"no_cats"`
	// CatsStay keeps Haku and Milo on the dashboard all the time, settled on
	// top of or beside what it shows, rather than only coming by now and then.
	CatsStay bool `toml:"cats_stay"`
}

// Enabled reports whether a Hearth server is set up.
func (h Hearth) Enabled() bool { return h.URL != "" && h.Key != "" }

// Home is the connection to Home Assistant.
type Home struct {
	// URL is the address of Home Assistant, e.g. "http://homeassistant.local:8123".
	URL string `toml:"url"`
	// Token is a long-lived access token, created on the profile page there.
	Token string `toml:"token"`
	// Entities are the ids of the things to show as tiles, e.g. "light.sofa".
	Entities []string `toml:"entities"`
}

// Enabled reports whether Home Assistant is set up.
func (h Home) Enabled() bool { return h.URL != "" && h.Token != "" }

// Update controls automatic updates.
type Update struct {
	// Auto installs new releases by itself, at night, when no app is open.
	Auto bool `toml:"auto"`
}

var entityPattern = regexp.MustCompile(`^[a-z_]+\.[a-z0-9_]+$`)

func (c *Config) validateExtras() error {
	for i, u := range c.Calendar.URLs {
		u = strings.TrimSpace(u)
		c.Calendar.URLs[i] = u
		parsed, err := url.Parse(u)
		if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https" && parsed.Scheme != "webcal") {
			return fmt.Errorf("calendar link %d must start with https:// or webcal://", i+1)
		}
	}
	if len(c.Calendar.URLs) > 10 {
		return fmt.Errorf("at most 10 calendars can be shown")
	}
	if c.Calendar.Days == 0 {
		c.Calendar.Days = 14
	}
	if c.Calendar.Days < 1 || c.Calendar.Days > 60 {
		return fmt.Errorf("calendar.days must be between 1 and 60, got %d", c.Calendar.Days)
	}
	if len(c.Radio) > 12 {
		return fmt.Errorf("at most 12 radio stations can be shown")
	}
	for i := range c.Radio {
		st := &c.Radio[i]
		st.Name, st.URL = strings.TrimSpace(st.Name), strings.TrimSpace(st.URL)
		parsed, err := url.Parse(st.URL)
		if st.Name == "" || err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			return fmt.Errorf("radio station %d needs a name and the http:// or https:// address of its stream", i+1)
		}
	}
	c.Home.URL = strings.TrimRight(strings.TrimSpace(c.Home.URL), "/")
	if c.Home.URL != "" {
		parsed, err := url.Parse(c.Home.URL)
		if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			return fmt.Errorf("the Home Assistant address must be a full http:// or https:// address, got %q", c.Home.URL)
		}
	}
	if len(c.Home.Entities) > 16 {
		return fmt.Errorf("at most 16 Home Assistant tiles can be shown")
	}
	for _, e := range c.Home.Entities {
		if !entityPattern.MatchString(e) {
			return fmt.Errorf("%q is not a Home Assistant entity id like light.sofa", e)
		}
	}
	return nil
}

// Server holds HTTP settings.
type Server struct {
	Listen string `toml:"listen"`
	// Names lists further names PiDash may be opened by, beyond the Pi's
	// addresses and the names home networks give (ending in .local, .lan
	// and the like): a name of your own, such as "tv.example.org".
	Names []string `toml:"names"`
}

// Display holds settings that are forwarded to the browser.
type Display struct {
	// SafeArea is the inset applied on every edge as a fraction of the screen,
	// for TVs that overscan. 0.03 means 3%.
	SafeArea float64 `toml:"safe_area" json:"safe_area"`
	// DebugKeys shows the last raw key code and mapped action on screen.
	// Useful while mapping a new TV remote over CEC.
	DebugKeys bool `toml:"debug_keys" json:"debug_keys"`
	// PixelShift nudges the whole UI by a few pixels periodically to avoid
	// burn-in on OLED and plasma panels. 0 disables it.
	PixelShift int `toml:"pixel_shift" json:"pixel_shift"`
	// AppRowTimeout closes the app row after this many seconds without a
	// key press or pointer movement, returning to the clock. 0 keeps it open.
	AppRowTimeout int `toml:"app_row_timeout" json:"app_row_timeout"`
	// NightStart and NightEnd ("HH:MM") bound the hours in which the
	// dashboard shows only a dim clock on black. Both empty switches it off.
	NightStart string `toml:"night_start" json:"night_start"`
	NightEnd   string `toml:"night_end" json:"night_end"`
	// EveningDim darkens the picture as the evening comes, from sunset on:
	// "off" (default), "light" or "strong".
	EveningDim string `toml:"evening_dim" json:"evening_dim"`
	// Language of everything on screen: "en", "de", "fr" or "it".
	Language string `toml:"language" json:"language"`
	// Look is how the dashboard is laid out: "full" (default), the photo
	// across the whole screen with the texts in its corners; "line", the
	// photo across the whole screen with everything on one line along its
	// bottom edge; or "framed", the photo hung on a wall in its own colour
	// with the texts beside it.
	Look string `toml:"look" json:"look"`
	// ClockPosition is the corner the clock sits in: "bottom-left" (default),
	// "bottom-right", "top-left" or "top-right".
	ClockPosition string `toml:"clock_position" json:"clock_position"`
	// ClockSize is "large" (default), "medium" or "small".
	ClockSize string `toml:"clock_size" json:"clock_size"`
	// ClockStyle is "bold" (default), "slim" or "analog", a clock with hands.
	ClockStyle string `toml:"clock_style" json:"clock_style"`
	// View is what the dashboard shows when it starts: "clock" (default),
	// "details" (also the weather and the photo's caption) or "photo" (only
	// the photo). Up and Down switch between them at any time.
	View string `toml:"view" json:"view"`
	// Caption says whether a photo has its caption (album, place and date):
	// "on" or "off". WeatherDetail says how much of the weather the dashboard
	// shows: "off", "short" (temperature and conditions) or "full" (also the
	// place, what it feels like and the chance of rain). Empty leaves either
	// to View, as before they existed.
	Caption       string `toml:"caption" json:"caption"`
	WeatherDetail string `toml:"weather_detail" json:"weather_detail"`
	// LockView keeps the dashboard as it is set: Down on the remote does not
	// step on to "everything" and "only the photo".
	LockView bool `toml:"lock_view" json:"lock_view"`
	// Background is how the background without photos behaves: "moving"
	// (default) drifts and reacts to the remote; "still" is painted once and
	// costs the Pi no work.
	Background string `toml:"background" json:"background"`
	// HiddenTiles names the tiles of PiDash's own that are left out of the
	// app row: "weather", "sound", "bluetooth", "sleep", "wifi", "status",
	// "desktop", "power". Settings cannot be hidden.
	HiddenTiles []string `toml:"hidden_tiles" json:"hidden_tiles"`
	// Tiles is how the tiles of the app row are drawn: "glow" (default),
	// with a glow in the icon's colour and soft shadows, or "plain", flat,
	// which is less work for the Pi on a 4K screen.
	Tiles string `toml:"tiles" json:"tiles"`
	// Processor is how the status page says how busy the processor is:
	// "percent" (default), as a share of all its cores; "load", the load
	// average as Linux has it, beside the number of cores; or "both".
	Processor string `toml:"processor" json:"processor"`
	// Performance trades smoothness for the work the Pi has to do, and so
	// for the power it draws and the heat it makes: "smooth", "balanced"
	// (default) or "saver".
	Performance string `toml:"performance" json:"performance"`
	// BackgroundFPS sets how many pictures a second the moving background
	// is drawn with, from 1 to 60; 0 leaves it to Performance.
	BackgroundFPS int `toml:"background_fps" json:"background_fps"`
	// Sounds plays a small sound when the remote moves the highlight or
	// chooses something.
	Sounds bool `toml:"sounds" json:"sounds"`
	// Use 24-hour time.
	Clock24h bool `toml:"clock_24h" json:"clock_24h"`
	// Locale used for date formatting, e.g. "en-GB". Empty uses the browser default.
	Locale string `toml:"locale" json:"locale"`
}

// Input maps browser KeyboardEvent.code values to dashboard actions, and
// names the remote-control keys that close an app.
type Input struct {
	Keys map[string]string `toml:"keys"`
	// AppExitKeys are Linux key names (KEY_EXIT, KEY_BACK, …) that return from
	// an app to the dashboard when held for AppExitHold. They are read straight
	// from the remote, so they work while the app has the screen.
	AppExitKeys []string `toml:"app_exit_keys"`
	// AppExitHold is how long the key must be held; "0s" acts on the first press.
	AppExitHold Duration `toml:"app_exit_hold"`
	// AppExitPresses is how many quick presses of the remote's Back in a
	// row leave an app as well, for TVs that do not report a held button.
	// 0 switches it off.
	AppExitPresses int `toml:"app_exit_presses"`
	// RemoteKeys maps extra Linux key names from the TV remote (KEY_RED, …) to
	// dashboard actions, on top of the built-in ones for OK, Back and so on.
	RemoteKeys map[string]string `toml:"remote_keys"`
	// PadInWebsites makes a game controller press keyboard keys inside
	// website apps (arrows, Enter, Escape), which know no controllers.
	PadInWebsites bool `toml:"controller_in_websites"`
}

// Remote configures the phone remote.
type Remote struct {
	// MouseKeyboard lets the phone act as a mouse and keyboard for whatever is
	// on screen. Off by default: it gives every device on the home network
	// control of the desktop session.
	MouseKeyboard bool `toml:"mouse_keyboard"`
	// PIN, when set, must be entered on the phone before it can act as mouse
	// and keyboard.
	PIN string `toml:"pin"`
}

// TV is the daily schedule for switching the TV off and on over HDMI-CEC.
// Games configures the tiles PiDash makes for games.
type Games struct {
	// Moonlight shows the games of the PCs Moonlight is paired with as
	// tiles of their own, next to the apps.
	Moonlight bool `toml:"moonlight"`
	// RetroArch shows the games marked as favourites in RetroArch, and the
	// ones played there last, as tiles of their own.
	RetroArch bool `toml:"retroarch"`
	// Page gathers the games on a page of their own, behind one "Games"
	// tile, instead of a tile for every game in the app row.
	Page bool `toml:"page"`
	// OpenOnController opens that page when a game controller switches
	// the TV on, as a games console would.
	OpenOnController bool `toml:"open_on_controller"`
}

// Where the videos are.
const (
	VideoSourceNone     = ""
	VideoSourceFolder   = "folder"
	VideoSourceSynology = "synology"
)

// Videos configures the page of films and home videos.
type Videos struct {
	// Source is "folder" (folders on the Pi, a mounted share among them),
	// "synology" (the shared folders of the NAS the photos come from, read
	// with the same account), or "" for no videos.
	Source string `toml:"source"`
	// Folders are, for "folder", full paths on the Pi; for "synology", the
	// shared folders to offer, like "/video": none offers all the account
	// may read.
	Folders []string `toml:"folders"`
	// Player is the program that plays them: "mpv", "vlc" or another
	// command. Empty uses mpv, or VLC where mpv is not installed.
	Player string `toml:"player"`
}

func (v *Videos) validate(nas SynologyPhotos) error {
	for i, f := range v.Folders {
		v.Folders[i] = strings.TrimSpace(f)
		if !strings.HasPrefix(v.Folders[i], "/") {
			return fmt.Errorf("videos.folders must be full paths that start with a /, got %q", f)
		}
	}
	switch v.Source {
	case VideoSourceNone:
	case VideoSourceFolder:
		if len(v.Folders) == 0 {
			return fmt.Errorf("videos.folders must name at least one folder, like /home/pi/Videos")
		}
	case VideoSourceSynology:
		if nas.URL == "" || nas.Username == "" || nas.Password == "" {
			return fmt.Errorf("videos.source \"synology\" uses the NAS login of the photos: set url, username and password under [photos.synology]")
		}
	default:
		return fmt.Errorf("videos.source must be %q, %q or empty, got %q", VideoSourceFolder, VideoSourceSynology, v.Source)
	}
	return nil
}

// Wifi is the network visitors may use. Its name and password are shown on
// the TV as a code a phone can scan.
type Wifi struct {
	Name     string `toml:"name"`
	Password string `toml:"password"`
	// Hidden marks a network that does not announce its name.
	Hidden bool `toml:"hidden"`
}

// Sound configures where the Pi's sound goes.
// Bluetooth holds what PiDash does with Bluetooth devices by itself.
type Bluetooth struct {
	// DisconnectWithTV disconnects game controllers, headphones and speakers
	// when the TV goes off, so that they switch themselves off instead of
	// running their batteries down.
	DisconnectWithTV bool `toml:"disconnect_with_tv"`
}

type Sound struct {
	// FollowBluetooth moves the sound to Bluetooth headphones or a speaker
	// when they connect, and back when they disconnect.
	FollowBluetooth bool `toml:"follow_bluetooth"`
	// RemoteVolume makes the remote's channel up and down buttons the
	// volume while the sound goes to headphones or a speaker rather than to
	// the TV, whose own volume buttons do nothing for those.
	RemoteVolume bool `toml:"remote_volume"`
	// SpotifyConnect and AirPlay make the Pi a speaker that phones can play
	// to, for the Spotify app and for Apple devices. Each needs its program
	// on the Pi: librespot and shairport-sync.
	SpotifyConnect bool `toml:"spotify_connect"`
	AirPlay        bool `toml:"airplay"`
	// SpeakerName is what the Pi is called in those apps.
	SpeakerName string `toml:"speaker_name"`
}

// TV configures the daily power schedule over HDMI-CEC.
type TV struct {
	// Off and On are times of day like "23:30"; empty means "do not".
	Off string `toml:"off"`
	On  string `toml:"on"`
	// IdleOff switches the TV off when no button was pressed for this long
	// and nothing is being watched or listened to; at least five minutes.
	// Empty or zero: never.
	IdleOff Duration `toml:"idle_off"`
	// WakeOnStart switches the TV on whenever the dashboard starts: when
	// the Pi is switched on, but also when the dashboard is started again
	// after a fault or from afar. Off by default: a TV in standby stays so.
	WakeOnStart bool `toml:"wake_on_start"`
	// WakeOnController switches the TV on, and to the Pi, when a game
	// controller is switched on while the TV is in standby.
	WakeOnController bool `toml:"wake_on_controller"`
	// ControllerVolume lets a game controller change the volume: its logo
	// button held, and up or down.
	ControllerVolume bool `toml:"controller_volume"`
	// VolumeTo is who sets the volume: "tv", or "audio" for a soundbar or
	// receiver connected by HDMI.
	VolumeTo string `toml:"volume_to"`
	// Inputs are other devices on the TV, each a tile in the app row that
	// has the TV show that device.
	Inputs []TVInput `toml:"inputs"`
}

// TVInput is another device on the TV: a games console, a set-top box.
type TVInput struct {
	// Name is what the tile is called.
	Name string `toml:"name" json:"name"`
	// Port is the TV's HDMI socket it is plugged into, counted from 1.
	Port int `toml:"port" json:"port,omitempty"`
	// Address is for a device behind a receiver or soundbar, which has an
	// address like "1.2.0.0" instead of a socket of the TV's own.
	Address string `toml:"address" json:"address,omitempty"`
}

var tvAddressPattern = regexp.MustCompile(`^[1-9a-f]\.[0-9a-f]\.[0-9a-f]\.[0-9a-f]$`)

// Where returns the address the TV knows the device by.
func (i TVInput) Where() string {
	if i.Address != "" {
		return strings.ToLower(i.Address)
	}
	return fmt.Sprintf("%x.0.0.0", i.Port)
}

func (t *TV) validateInputs() error {
	if len(t.Inputs) > 8 {
		return fmt.Errorf("tv.inputs: at most eight")
	}
	for i := range t.Inputs {
		in := &t.Inputs[i]
		in.Name = strings.TrimSpace(in.Name)
		in.Address = strings.ToLower(strings.TrimSpace(in.Address))
		switch {
		case in.Name == "" || len(in.Name) > 40 || strings.ContainsAny(in.Name, "\r\n"):
			return fmt.Errorf("tv.inputs[%d]: name must be a few words, like \"PlayStation\"", i)
		case in.Address != "" && !tvAddressPattern.MatchString(in.Address):
			return fmt.Errorf("tv.inputs[%d] (%s): address must look like 2.0.0.0, got %q", i, in.Name, in.Address)
		case in.Address == "" && (in.Port < 1 || in.Port > 15):
			return fmt.Errorf("tv.inputs[%d] (%s): port must be the number of the TV's HDMI socket, from 1", i, in.Name)
		}
	}
	return nil
}

var clockPattern = regexp.MustCompile(`^([01]?\d|2[0-3]):[0-5]\d$`)

// sunPattern matches a time that follows the sun: "sunset", "sunrise", and
// either moved by minutes, as in "sunset+90" or "sunrise-30".
var sunPattern = regexp.MustCompile(`^(sunrise|sunset)([+-]\d{1,3})?$`)

// System configures the system-stats provider.
type System struct {
	Enabled  bool     `toml:"enabled"`
	Interval Duration `toml:"interval"`
	// CoolAbove is the temperature in °C above which the dashboard stops
	// its moving background and the movement of photos until the Pi has
	// cooled down again. 0 never does.
	CoolAbove float64 `toml:"cool_above"`
}

// Kiosk configures how the fullscreen browser on the TV is started and stopped.
type Kiosk struct {
	// Unit is the systemd user unit that runs the browser. Empty disables the
	// "Show on TV" / "Exit to desktop" controls.
	Unit string `toml:"unit"`
	// Watchdog restarts the browser when the dashboard in it has stopped
	// answering for a few minutes.
	Watchdog bool `toml:"watchdog"`
	// Resolution is the picture the TV is sent while the dashboard runs:
	// "desktop" (default) leaves it as the Pi's desktop is set; "1080p" has
	// a screen that is set to more than 1920 x 1080 switched to that for as
	// long, which is a quarter of the work at 4K.
	Resolution string `toml:"resolution"`
}

// Weather configures the forecast from Open-Meteo. It is on when a location
// or coordinates are set.
type Weather struct {
	// Location is a place name, like "Zurich" or "Portland, Oregon".
	Location string `toml:"location"`
	// Latitude and Longitude pin the exact spot instead of a place name.
	Latitude  *float64 `toml:"latitude"`
	Longitude *float64 `toml:"longitude"`
	// Name overrides the label shown on the TV.
	Name string `toml:"name"`
	// Units is "metric" (°C, km/h, mm) or "imperial" (°F, mph, inch).
	Units    string   `toml:"units"`
	Interval Duration `toml:"interval"`
	// Radar offers the rain radar beside the forecast: where it rained in
	// the last hour, over a map. The pictures come from RadarURL, the list
	// of RainViewer by default.
	Radar    bool   `toml:"radar"`
	RadarURL string `toml:"radar_url"`
}

// Enabled reports whether a place has been configured.
func (w Weather) Enabled() bool {
	return strings.TrimSpace(w.Location) != "" || (w.Latitude != nil && w.Longitude != nil)
}

func (w *Weather) validate() error {
	w.Location = strings.TrimSpace(w.Location)
	if w.RadarURL != "" {
		if u, err := url.Parse(w.RadarURL); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fmt.Errorf("weather.radar_url must be a web address, got %q", w.RadarURL)
		}
	}
	if (w.Latitude == nil) != (w.Longitude == nil) {
		return fmt.Errorf("weather: set both latitude and longitude, or neither")
	}
	if w.Latitude != nil && (*w.Latitude < -90 || *w.Latitude > 90 || *w.Longitude < -180 || *w.Longitude > 180) {
		return fmt.Errorf("weather: latitude must be between -90 and 90, longitude between -180 and 180")
	}
	if w.Units != "metric" && w.Units != "imperial" {
		return fmt.Errorf("weather.units must be \"metric\" or \"imperial\", got %q", w.Units)
	}
	if w.Interval.Duration < 5*time.Minute {
		return fmt.Errorf("weather.interval must be at least 5m")
	}
	return nil
}

// Photo sources for the background slideshow.
const (
	PhotoSourceNone     = ""
	PhotoSourceSynology = "synology"
	PhotoSourceFolder   = "folder"
	PhotoSourceImmich   = "immich"
	PhotoSourceShare    = "share"
)

// Photos configures the background slideshow.
type Photos struct {
	// Source is "synology", "folder", or "" for no photos.
	Source string `toml:"source"`
	// Interval is how long each photo stays on screen.
	Interval Duration `toml:"interval"`
	// Refresh is how often the chosen folders are re-read for new photos.
	Refresh Duration `toml:"refresh"`
	// Motion animates the photos with slow pans and zooms: "off" (default),
	// "whole" (the whole photo always stays on screen) or "fill" (the photo
	// fills the screen and its edges may drift out of view).
	Motion string `toml:"motion"`
	// PairPortraits shows two upright photos side by side.
	PairPortraits bool `toml:"pair_portraits"`
	// OnThisDay shows photos taken on today's date in earlier years first.
	OnThisDay bool `toml:"on_this_day"`
	// Videos also shows short video clips, without sound.
	Videos bool `toml:"videos"`
	// Art offers paintings from a museum's open collection in place of the
	// photos, switched to and back from the bar that Up opens.
	Art bool `toml:"art"`
	// SkipOdd leaves out what is in a photo folder but is no photo for the
	// wall: screenshots (by their file name) and very small pictures.
	SkipOdd bool `toml:"skip_odd"`
	// Map shows a map beside a photo that knows where it was taken. The map
	// comes from MapTiles, a web address with {z}, {x} and {y} in it.
	Map      bool   `toml:"map"`
	MapTiles string `toml:"map_tiles"`
	// CacheMB limits the disk space used for rendered photos.
	CacheMB  int            `toml:"cache_mb"`
	Synology SynologyPhotos `toml:"synology"`
	// Immich is the connection to an Immich server, and Share the one to a
	// shared folder on the network.
	Immich ImmichPhotos `toml:"immich"`
	Share  SharePhotos  `toml:"share"`
	Folder PhotoFolder  `toml:"folder"`
}

// SynologyPhotos is the connection to Synology Photos on a NAS.
type SynologyPhotos struct {
	// URL is the address of DSM, e.g. "http://192.168.1.20:5000".
	URL      string `toml:"url"`
	Username string `toml:"username"`
	Password string `toml:"password"`
	// InsecureTLS accepts a self-signed HTTPS certificate.
	InsecureTLS bool `toml:"insecure_tls"`
	// Quality is "original" (render from the full file, sharpest) or
	// "preview" (use the NAS's ready-made 1280-pixel preview, fastest).
	Quality string `toml:"quality"`
	// DeviceID is, for an account with 2-step verification, the token by
	// which the NAS knows PiDash as a trusted device, so that it asks for no
	// code. The settings page gets it by signing in once with a code.
	DeviceID string `toml:"device_id"`
}

// ImmichPhotos is the connection to an Immich server.
type ImmichPhotos struct {
	// URL is the address Immich is opened with, e.g. "http://192.168.1.20:2283".
	URL string `toml:"url"`
	// APIKey is made in Immich under Account Settings, API Keys.
	APIKey string `toml:"api_key"`
	// InsecureTLS accepts a self-signed HTTPS certificate.
	InsecureTLS bool `toml:"insecure_tls"`
	// Quality is "original" (the full file where PiDash can read it,
	// sharpest) or "preview" (Immich's smaller copy, fastest).
	Quality string `toml:"quality"`
}

// SharePhotos is a shared folder on the network (SMB): on a NAS, a router
// with a disk, another computer.
type SharePhotos struct {
	// Host is the computer's name or address, e.g. "nas.local".
	Host string `toml:"host"`
	// Name is the share's name; Folder a folder inside it, or empty.
	Name   string `toml:"name"`
	Folder string `toml:"folder"`
	// Username and Password sign in; both empty reads as a guest.
	Username string `toml:"username"`
	Password string `toml:"password"`
}

// PhotoFolder is a folder of photos on the Pi or a mounted share.
type PhotoFolder struct {
	Path string `toml:"path"`
}

// Photo quality settings.
const (
	PhotoQualityOriginal = "original"
	PhotoQualityPreview  = "preview"

	PhotoMotionOff   = "off"
	PhotoMotionWhole = "whole"
	PhotoMotionFill  = "fill"
)

// App launch modes.
const (
	AppModeDesktop = "desktop"
	AppModeConsole = "console"
)

// Browsers a web app can run in.
const (
	BrowserChromium = "chromium"
	BrowserFirefox  = "firefox"
)

// App is something that can be launched from the dashboard: either a program
// (Command) or a website shown fullscreen in its own browser profile (URL).
type App struct {
	// ID is a short unique name used in URLs and unit names: a-z, 0-9 and "-".
	ID string `toml:"id"`
	// Name is shown on the TV. Defaults to ID.
	Name string `toml:"name"`
	// Command is run with `sh -c` as the desktop user. Use this or URL, not both.
	Command string `toml:"command"`
	// URL makes this a web app: the address is opened fullscreen in Browser.
	URL string `toml:"url"`
	// Browser for a web app: "chromium" (default) or "firefox".
	Browser string `toml:"browser"`
	// AdBlock installs the browser add-on uBlock Origin into the app's
	// browser profile (Firefox only).
	AdBlock bool `toml:"adblock"`
	// UserAgent overrides the browser's user agent for a web app, for sites
	// that only show their TV interface to TVs.
	UserAgent string `toml:"user_agent"`
	// Mode is "desktop" (default) or "console" (own virtual terminal).
	Mode string `toml:"mode"`
	// Icon is optional: a path to an SVG or PNG, or an icon name. When empty
	// the icon of the installed program or a built-in one is used.
	Icon string `toml:"icon"`
	// Window is the name of the program's window (its app id), by which
	// PiDash can give it the keyboard. Filled in from the menu entry for
	// installed programs; rarely needed by hand.
	Window string `toml:"window"`
	// Background keeps the app running when it is left: it is only put
	// behind the dashboard, so that its music carries on. For websites
	// that play music, such as Spotify.
	Background bool `toml:"background"`
	// Zoom enlarges a web app, for sites drawn too small on a 4K screen:
	// 1.5 shows everything half as large again. 0 or 1 leaves it alone.
	Zoom float64 `toml:"zoom"`
	// Arrows makes the arrow keys move from one thing on a website to the
	// next (links, buttons), so that a site made for a mouse can be used
	// with the TV's remote. Chromium only.
	Arrows bool `toml:"arrows"`
}

var appIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,31}$`)

// Duration is a time.Duration that decodes from TOML strings like "30s".
type Duration struct{ time.Duration }

// UnmarshalText implements encoding.TextUnmarshaler.
func (d *Duration) UnmarshalText(b []byte) error {
	v, err := time.ParseDuration(string(b))
	if err != nil {
		return err
	}
	d.Duration = v
	return nil
}

// MarshalText implements encoding.TextMarshaler.
func (d Duration) MarshalText() ([]byte, error) { return []byte(d.String()), nil }

// Default returns the built-in configuration. Values from the file override it.
func Default() Config {
	return Config{
		Server:  Server{Listen: ":8080"},
		Display: Display{Sounds: true, SafeArea: 0.03, DebugKeys: true, PixelShift: 4, AppRowTimeout: 30, Clock24h: true, Performance: "balanced"},
		Input: Input{PadInWebsites: true, AppExitKeys: []string{}, AppExitHold: Duration{2 * time.Second}, AppExitPresses: 3, Keys: map[string]string{
			"ArrowUp":        "up",
			"ArrowDown":      "down",
			"ArrowLeft":      "left",
			"ArrowRight":     "right",
			"Enter":          "select",
			"NumpadEnter":    "select",
			"Space":          "select",
			"Escape":         "back",
			"Backspace":      "back",
			"BrowserBack":    "back",
			"MediaPlayPause": "playpause",
			"MediaTrackNext": "next", "MediaTrackPrevious": "previous",
			"MediaPlay":   "playpause",
			"MediaPause":  "playpause",
			"ContextMenu": "menu",
			"Home":        "home",
			"F10":         "exit",
			// Keyboard shortcuts.
			"KeyA":     "menu",
			"KeyW":     "weather",
			"KeyS":     "settings",
			"KeyP":     "playpause",
			"KeyH":     "help",
			"F1":       "help",
			"Slash":    "help",
			"PageUp":   "left",
			"PageDown": "right",
			"Digit0":   "0", "Digit1": "1", "Digit2": "2", "Digit3": "3", "Digit4": "4",
			"Digit5": "5", "Digit6": "6", "Digit7": "7", "Digit8": "8", "Digit9": "9",
		}},
		System:    System{Enabled: true, Interval: Duration{10 * time.Second}, CoolAbove: 75},
		Kiosk:     Kiosk{Unit: "pidash-kiosk.service", Watchdog: true},
		TV:        TV{WakeOnController: true, ControllerVolume: true, VolumeTo: "tv"},
		Sound:     Sound{FollowBluetooth: true, RemoteVolume: true},
		Bluetooth: Bluetooth{DisconnectWithTV: true},
		Games:     Games{Moonlight: true, RetroArch: true, Page: true, OpenOnController: true},
		Weather:   Weather{Units: "metric", Interval: Duration{15 * time.Minute}, Radar: true},
		Calendar:  Calendar{Days: 14},
		Photos: Photos{
			Interval: Duration{30 * time.Second},
			Refresh:  Duration{6 * time.Hour},
			CacheMB:  2000,
			Map:      true,
			Art:      true,
			SkipOdd:  true,
			MapTiles: maps.DefaultURL,
			Synology: SynologyPhotos{Quality: PhotoQualityOriginal},
			Immich:   ImmichPhotos{Quality: PhotoQualityOriginal},
		},
	}
}

// Load reads path (if non-empty) over the defaults and validates the result.
func Load(path string) (Config, error) {
	cfg := Default()
	if path == "" {
		return cfg, cfg.Finish()
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return cfg, err
	}
	// Keys in the file are added to the built-in key map, so shortcuts that
	// arrive with an update work without editing the settings. Mapping a key
	// to "none" switches a built-in one off.
	var file struct {
		Input struct {
			Keys map[string]string `toml:"keys"`
		} `toml:"input"`
	}
	if err := toml.Unmarshal(data, &file); err != nil {
		return cfg, fmt.Errorf("parse %s: %w", path, err)
	}
	keys := cfg.Input.Keys
	md, err := toml.Decode(string(data), &cfg)
	if err != nil {
		return cfg, fmt.Errorf("parse %s: %w", path, err)
	}
	for k, v := range file.Input.Keys {
		keys[k] = v
	}
	for k, v := range keys {
		if v = strings.ToLower(strings.TrimSpace(v)); v == "" || v == "none" {
			delete(keys, k)
		} else {
			keys[k] = v
		}
	}
	cfg.Input.Keys = keys
	// A key this version does not know (a typo, or one from another version)
	// is left aside and named, rather than making the whole file unusable.
	for _, k := range md.Undecoded() {
		cfg.Unknown = append(cfg.Unknown, k.String())
	}
	return cfg, cfg.Finish()
}

// Finish fills in per-entry defaults and validates the configuration.
func (c *Config) Finish() error {
	seen := map[string]bool{}
	for i := range c.Apps {
		a := &c.Apps[i]
		a.ID = strings.TrimSpace(a.ID)
		if !appIDPattern.MatchString(a.ID) {
			return fmt.Errorf("apps[%d].id %q must be 1-32 characters of a-z, 0-9 or '-', starting with a letter or digit", i, a.ID)
		}
		if seen[a.ID] {
			return fmt.Errorf("apps: duplicate id %q", a.ID)
		}
		seen[a.ID] = true
		if strings.TrimSpace(a.Name) == "" {
			a.Name = a.ID
		}
		a.Command, a.URL = strings.TrimSpace(a.Command), strings.TrimSpace(a.URL)
		switch {
		case a.Command == "" && a.URL == "":
			return fmt.Errorf("apps[%d] (%s): set either command (a program) or url (a website)", i, a.ID)
		case a.Command != "" && a.URL != "":
			return fmt.Errorf("apps[%d] (%s): set either command or url, not both", i, a.ID)
		}
		switch a.Mode {
		case "":
			a.Mode = AppModeDesktop
		case AppModeDesktop, AppModeConsole:
		default:
			return fmt.Errorf("apps[%d] (%s): mode must be %q or %q, got %q", i, a.ID, AppModeDesktop, AppModeConsole, a.Mode)
		}
		if a.URL != "" {
			u, err := url.Parse(a.URL)
			if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
				return fmt.Errorf("apps[%d] (%s): url must be a full http:// or https:// address, got %q", i, a.ID, a.URL)
			}
			if a.Mode != AppModeDesktop {
				return fmt.Errorf("apps[%d] (%s): a web app runs in a browser and needs mode = %q", i, a.ID, AppModeDesktop)
			}
			switch a.Browser {
			case "":
				a.Browser = BrowserChromium
			case BrowserChromium, BrowserFirefox:
			default:
				return fmt.Errorf("apps[%d] (%s): browser must be %q or %q, got %q", i, a.ID, BrowserChromium, BrowserFirefox, a.Browser)
			}
			// The add-on exists for Firefox; in another browser the
			// setting has nothing to act on, and is left aside.
			if a.Browser != BrowserFirefox {
				a.AdBlock = false
			}
			if a.Arrows && a.Browser != BrowserChromium {
				return fmt.Errorf("apps[%d] (%s): arrows = true needs browser = %q", i, a.ID, BrowserChromium)
			}
			if a.Zoom != 0 && (a.Zoom < 0.5 || a.Zoom > 4) {
				return fmt.Errorf("apps[%d] (%s): zoom must be between 0.5 and 4, got %v", i, a.ID, a.Zoom)
			}
			if strings.ContainsAny(a.UserAgent, "\r\n") {
				return fmt.Errorf("apps[%d] (%s): user_agent must be a single line", i, a.ID)
			}
		} else if a.Browser != "" || a.AdBlock || a.UserAgent != "" || a.Zoom != 0 || a.Arrows {
			return fmt.Errorf("apps[%d] (%s): browser, adblock, user_agent, zoom and arrows only apply to web apps (url)", i, a.ID)
		}
	}
	if err := c.Photos.validate(); err != nil {
		return err
	}
	if err := c.Videos.validate(c.Photos.Synology); err != nil {
		return err
	}
	if err := c.TV.validateInputs(); err != nil {
		return err
	}
	if err := c.Weather.validate(); err != nil {
		return err
	}
	for name, v := range map[string]string{"tv.off": c.TV.Off, "tv.on": c.TV.On} {
		if v != "" && !clockPattern.MatchString(v) {
			return fmt.Errorf("%s must be a time of day like \"23:30\", got %q", name, v)
		}
	}
	if c.TV.Off != "" && c.TV.Off == c.TV.On {
		return fmt.Errorf("tv.off and tv.on must be different times")
	}
	if n := len(c.Remote.PIN); n != 0 && (n < 4 || n > 32) {
		return fmt.Errorf("remote.pin must be 4 to 32 characters")
	}
	if c.Input.AppExitHold.Duration < 0 || c.Input.AppExitHold.Duration > 10*time.Second {
		return fmt.Errorf("input.app_exit_hold must be between 0s and 10s")
	}
	if d := c.Departures; d.Walk < 0 || d.Walk > 60 || len(d.Stop) > 120 || strings.ContainsAny(d.Stop, "\r\n") {
		return fmt.Errorf("departures: stop must be one line, and walk between 0 and 60 minutes")
	}
	if u := c.Departures.URL; u != "" && !strings.HasPrefix(u, "https://") && !strings.HasPrefix(u, "http://") {
		return fmt.Errorf("departures.url must start with https:// or http://")
	}
	if u := strings.TrimSpace(c.Pihole.URL); u != "" {
		if p, err := url.Parse(u); err != nil || (p.Scheme != "http" && p.Scheme != "https") || p.Host == "" {
			return fmt.Errorf("pihole.url must be the address of the Pi-hole, like http://127.0.0.1, got %q", u)
		}
	}
	if u := strings.TrimSpace(c.Hearth.URL); u != "" {
		if p, err := url.Parse(u); err != nil || (p.Scheme != "http" && p.Scheme != "https") || p.Host == "" {
			return fmt.Errorf("hearth.url must be Hearth's address, like http://192.168.1.20:8090, got %q", u)
		}
	}
	if k := c.Hearth.Key; k != "" && (!strings.HasPrefix(k, "hd_") || len(k) > 100 || strings.ContainsAny(k, " \r\n")) {
		return fmt.Errorf("hearth.key must be the key Hearth shows for a TV, starting with hd_")
	}
	if name := c.Sound.SpeakerName; len(name) > 60 || strings.ContainsAny(name, "\r\n") {
		return fmt.Errorf("sound.speaker_name must be one line of at most 60 characters")
	}
	if n := c.Input.AppExitPresses; n != 0 && (n < 2 || n > 6) {
		return fmt.Errorf("input.app_exit_presses must be 0 (off) or between 2 and 6, got %d", n)
	}
	// Tidies addresses and fills in defaults, so it must work on c itself.
	if err := c.validateExtras(); err != nil {
		return err
	}
	return c.validate()
}

func (p *Photos) validate() error {
	switch p.Motion {
	case "":
		p.Motion = PhotoMotionOff
	case PhotoMotionOff, PhotoMotionWhole, PhotoMotionFill:
	default:
		return fmt.Errorf("photos.motion must be %q, %q or %q, got %q", PhotoMotionOff, PhotoMotionWhole, PhotoMotionFill, p.Motion)
	}
	if p.Interval.Duration < 5*time.Second {
		return fmt.Errorf("photos.interval must be at least 5s")
	}
	if p.Refresh.Duration < time.Minute {
		return fmt.Errorf("photos.refresh must be at least 1m")
	}
	if err := maps.CheckURL(p.MapTiles); p.Map && err != nil {
		return fmt.Errorf("photos.map_tiles %v", err)
	}
	if p.CacheMB < 50 {
		return fmt.Errorf("photos.cache_mb must be at least 50")
	}
	switch p.Source {
	case PhotoSourceNone:
	case PhotoSourceSynology:
		s := &p.Synology
		s.URL = strings.TrimRight(strings.TrimSpace(s.URL), "/")
		u, err := url.Parse(s.URL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fmt.Errorf("photos.synology.url must be the address of your NAS, like http://192.168.1.20:5000, got %q", s.URL)
		}
		if s.Username == "" || s.Password == "" {
			return fmt.Errorf("photos.synology needs username and password")
		}
		if s.Quality != PhotoQualityOriginal && s.Quality != PhotoQualityPreview {
			return fmt.Errorf("photos.synology.quality must be %q or %q, got %q", PhotoQualityOriginal, PhotoQualityPreview, s.Quality)
		}
	case PhotoSourceFolder:
		if !strings.HasPrefix(p.Folder.Path, "/") {
			return fmt.Errorf("photos.folder.path must be a full path like /home/pi/Pictures, got %q", p.Folder.Path)
		}
	case PhotoSourceImmich:
		m := &p.Immich
		m.URL = strings.TrimRight(strings.TrimSpace(m.URL), "/")
		u, err := url.Parse(m.URL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fmt.Errorf("photos.immich.url must be the address of your Immich server, like http://192.168.1.20:2283, got %q", m.URL)
		}
		if strings.TrimSpace(m.APIKey) == "" {
			return fmt.Errorf("photos.immich needs an api_key: Immich makes one under Account Settings, API Keys")
		}
		if m.Quality != PhotoQualityOriginal && m.Quality != PhotoQualityPreview {
			return fmt.Errorf("photos.immich.quality must be %q or %q, got %q", PhotoQualityOriginal, PhotoQualityPreview, m.Quality)
		}
	case PhotoSourceShare:
		sh := &p.Share
		sh.Host, sh.Name = strings.TrimSpace(sh.Host), strings.TrimSpace(sh.Name)
		if sh.Host == "" || sh.Name == "" || strings.ContainsAny(sh.Host+sh.Name, " \t\r\n") {
			return fmt.Errorf("photos.share needs host (the computer's name or address) and name (the share's name)")
		}
		if sh.Username == "" && sh.Password != "" {
			return fmt.Errorf("photos.share has a password but no username")
		}
	default:
		return fmt.Errorf("photos.source must be %q, %q, %q, %q or empty, got %q", PhotoSourceSynology, PhotoSourceFolder, PhotoSourceImmich, PhotoSourceShare, p.Source)
	}
	return nil
}

func (c Config) validate() error {
	for _, choice := range []struct {
		name  string
		value *string
		of    []string
	}{
		{"language", &c.Display.Language, []string{"en", "de", "fr", "it"}},
		{"look", &c.Display.Look, []string{"full", "line", "framed"}},
		{"clock_position", &c.Display.ClockPosition, []string{"bottom-left", "bottom-right", "top-left", "top-right"}},
		{"clock_size", &c.Display.ClockSize, []string{"large", "medium", "small"}},
		{"clock_style", &c.Display.ClockStyle, []string{"bold", "slim", "analog"}},
		{"evening_dim", &c.Display.EveningDim, []string{"off", "light", "strong"}},
		{"view", &c.Display.View, []string{"clock", "details", "photo"}},
		{"caption", &c.Display.Caption, []string{"on", "off"}},
		{"weather_detail", &c.Display.WeatherDetail, []string{"off", "short", "full"}},
		{"background", &c.Display.Background, []string{"moving", "still"}},
		{"performance", &c.Display.Performance, []string{"smooth", "balanced", "saver"}},
		{"tiles", &c.Display.Tiles, []string{"glow", "plain"}},
		{"processor", &c.Display.Processor, []string{"percent", "load", "both"}},
	} {
		if *choice.value != "" && !slices.Contains(choice.of, *choice.value) {
			return fmt.Errorf("display.%s must be one of %s, got %q", choice.name, strings.Join(choice.of, ", "), *choice.value)
		}
	}
	if d := c.TV.IdleOff.Duration; d != 0 && d < 5*time.Minute {
		return fmt.Errorf("tv.idle_off must be at least 5m, or empty for never; got %s", d)
	}
	if r := c.Kiosk.Resolution; r != "" && r != "desktop" && r != "1080p" {
		return fmt.Errorf("kiosk.resolution must be %q or %q, got %q", "desktop", "1080p", r)
	}
	if c.Display.BackgroundFPS < 0 || c.Display.BackgroundFPS > 60 {
		return fmt.Errorf("display.background_fps must be between 1 and 60, or 0 to leave it to display.performance; got %d", c.Display.BackgroundFPS)
	}
	if v := c.TV.VolumeTo; v != "" && v != "tv" && v != "audio" {
		return fmt.Errorf("tv.volume_to must be \"tv\" or \"audio\", got %q", v)
	}
	if (c.Display.NightStart == "") != (c.Display.NightEnd == "") {
		return fmt.Errorf("display.night_start and display.night_end must both be set, or both be empty")
	}
	for name, v := range map[string]string{"night_start": c.Display.NightStart, "night_end": c.Display.NightEnd} {
		if v != "" && !clockPattern.MatchString(v) && !sunPattern.MatchString(v) {
			return fmt.Errorf("display.%s must be a time like 22:30, or follow the sun like \"sunset\" or \"sunset+60\"; got %q", name, v)
		}
	}
	if c.Display.AppRowTimeout < 0 || c.Display.AppRowTimeout > 3600 {
		return fmt.Errorf("display.app_row_timeout must be between 0 and 3600 seconds, got %d", c.Display.AppRowTimeout)
	}
	if c.Display.SafeArea < 0 || c.Display.SafeArea > 0.2 {
		return fmt.Errorf("display.safe_area must be between 0 and 0.2, got %v", c.Display.SafeArea)
	}
	if c.System.Interval.Duration < time.Second {
		return fmt.Errorf("system.interval must be at least 1s")
	}
	if t := c.System.CoolAbove; t != 0 && (t < 40 || t > 100) {
		return fmt.Errorf("system.cool_above must be 0 (never) or between 40 and 100 °C, got %v", t)
	}
	return nil
}

// OnlyTheDashboard takes out of the settings everything that needs the
// machine PiDash runs on: apps on its desktop, the TV on its HDMI cable, its
// sound, its controllers. It is what a container is run with, where there is
// only the dashboard to serve.
func (c *Config) OnlyTheDashboard() {
	c.Apps = nil
	c.Games = Games{}
	c.Videos = Videos{}
	c.TV = TV{}
	c.Kiosk = Kiosk{}
	c.Remote.MouseKeyboard = false
	c.Update.Auto = false
	c.Bluetooth.DisconnectWithTV = false
	c.Sound.RemoteVolume = false
	c.Sound.SpotifyConnect, c.Sound.AirPlay = false, false
}

// Client is the subset of the configuration sent to the browser.
type Client struct {
	Display Display           `json:"display"`
	Keys    map[string]string `json:"keys"`
	// Version is the running PiDash version. The dashboard reloads itself
	// when it changes, so an update reaches the TV without a restart.
	Version string `json:"version"`
	// Notices are problems the person at the TV should know about, such as a
	// mistake in the settings file or a port that was already taken.
	Notices []string `json:"notices"`
	// Started identifies this run of the backend. The dashboard reloads when
	// it changes, which is how saved settings reach the TV.
	Started int64 `json:"started"`
	// Radio are the stations in the app row.
	Radio []RadioStation `json:"radio"`
	// GuestWifi is the name of the network for visitors; empty when none is
	// set. Its password is fetched only when the code is shown.
	GuestWifi string `json:"guest_wifi"`
	// WhatsNew is what this version brought, to be shown once after an update.
	WhatsNew []string `json:"whats_new"`
	// PhotoMap is whether a map is shown beside a photo's details.
	PhotoMap bool `json:"photo_map"`
	// GamesPage is whether the games are on a page of their own.
	GamesPage bool `json:"games_page"`
	// Videos is whether a folder of videos is set up.
	Videos bool `json:"videos"`
	// TVInputs are the names of the other devices on the TV, in order.
	TVInputs []string `json:"tv_inputs"`
	// Radar is whether the rain radar is offered beside the forecast.
	Radar bool `json:"radar"`
	// Pihole is whether a Pi-hole is set up, whose page the app row offers.
	Pihole bool `json:"pihole"`
	// Hearth is whether a Hearth server is set up, whose game the app row
	// offers; Cats whether Haku and Milo wander across the dashboard.
	Hearth bool `json:"hearth"`
	Cats   bool `json:"cats"`
	// CatsStay is whether the cats stay on the dashboard all the time.
	CatsStay bool `json:"catsStay"`
	// Art is whether paintings are offered in place of the photos, and
	// ArtOn whether they are what is showing.
	Art   bool `json:"art"`
	ArtOn bool `json:"art_on"`
	// Setup asks the dashboard to show the questions of the first start:
	// nothing has been set up yet, and they were not waved away.
	Setup bool `json:"setup"`
	// Standalone is whether only the dashboard is served (a container):
	// there is no desktop to leave for and no machine to switch off.
	Standalone bool `json:"standalone"`
}

// ForClient returns the browser-facing view of the configuration.
func (c Config) ForClient() Client {
	stations := c.Radio
	if stations == nil {
		stations = []RadioStation{}
	}
	inputs := []string{}
	for _, in := range c.TV.Inputs {
		inputs = append(inputs, in.Name)
	}
	return Client{TVInputs: inputs, Radar: c.Weather.Radar, Display: c.Display, Keys: c.Input.Keys, Radio: stations, GuestWifi: c.Wifi.Name, PhotoMap: c.Photos.Map, GamesPage: c.Games.Page, Videos: c.Videos.Source != "", Pihole: c.Pihole.Enabled(), Hearth: c.Hearth.Enabled(), Cats: c.Hearth.Enabled() && !c.Hearth.NoCats,
		CatsStay: c.Hearth.Enabled() && !c.Hearth.NoCats && c.Hearth.CatsStay}
}
