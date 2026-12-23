# PiDash build, deploy and release.
#
# Development
#   make dev            run backend (-mock) + Vite dev server with HMR
#   make build          build frontend and a native binary into bin/pidash
#   make lint test      static checks and tests
#   make e2e            end-to-end tests: the TV remote on the real pages, in a
#                       browser (needs "make build" and Playwright's Chromium)
#
# Your own Pi, straight from this checkout (override with PI_HOST=pi@192.168.1.50)
#   make install        first-time install over SSH
#   make deploy         push a new build over SSH and restart the backend
#   make uninstall      remove PiDash from the Pi again
#   make install-local  install on this machine (when working on the Pi itself)
#   Add INSTALL_FLAGS="--autostart --console-apps --phone-input" as needed.
#
# Releases
#   make dist                    build the release packages into dist/
#   make release VERSION=v0.2.0  tag and push; GitHub Actions builds and publishes
#                                the release, which the one-line installer and
#                                every Pi's update.sh then pick up
#   (or, without a checkout: GitHub -> Actions -> Release -> Run workflow)

PI_HOST  ?= pi@pidash.local
VERSION  ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
LDFLAGS   = -s -w -X main.version=$(VERSION)

INSTALL_FLAGS ?=
APP_DIR   = .local/share/pidash

.PHONY: dev dev-backend dev-web build build-web build-pi deploy install install-local uninstall lint test e2e integration clean dist release site-shots site-demo

dev:
	@$(MAKE) -j2 dev-backend dev-web

dev-backend:
	go run ./cmd/pidash -v -mock -listen 127.0.0.1:8080

dev-web:
	cd web && npm run dev

build-web: web/node_modules
	cd web && npm run build

web/node_modules: web/package.json
	cd web && npm install --no-audit --no-fund
	@touch web/node_modules

build: build-web
	go build -ldflags="$(LDFLAGS)" -o bin/pidash ./cmd/pidash

build-pi: build-web
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -ldflags="$(LDFLAGS)" -o bin/pidash-arm64 ./cmd/pidash

deploy: build-pi
	scp bin/pidash-arm64 $(PI_HOST):$(APP_DIR)/pidash.new
	ssh $(PI_HOST) 'mv -f $(APP_DIR)/pidash.new $(APP_DIR)/pidash && systemctl --user restart pidash && systemctl --user --no-pager --lines=5 status pidash'

install: build-pi
	ssh $(PI_HOST) 'mkdir -p /tmp/pidash-install'
	scp -r bin/pidash-arm64 deploy config.example.toml install.sh $(PI_HOST):/tmp/pidash-install/
	ssh -t $(PI_HOST) 'cd /tmp/pidash-install && bash deploy/install.sh $(INSTALL_FLAGS); rc=$$?; cd / && rm -r /tmp/pidash-install; exit $$rc'

install-local: build
	bash deploy/install.sh --binary bin/pidash $(INSTALL_FLAGS)

uninstall:
	ssh $(PI_HOST) 'bash $(APP_DIR)/uninstall.sh'

lint:
	go vet ./...
	go vet -tags integration ./test/...
	@test -z "$$(gofmt -l .)" || (echo "gofmt needed:"; gofmt -l .; exit 1)
	cd web && npx tsc --noEmit
	@if command -v shellcheck >/dev/null 2>&1; then shellcheck -S warning install.sh deploy/*.sh scripts/*.sh; else echo "shellcheck not installed, skipping the shell scripts"; fi

# With the race detector, as CI runs them: a test that passes without it
# and fails with it has failed there before.
test:
	go test -race ./...

# Tries PiDash as it is shipped: the release's packages installed by the real
# installer into a throwaway home, updated and removed again; the container
# image; a share on a real Samba server. Takes a few minutes; needs bash,
# curl and, for the last two, Docker (they are skipped without it).
integration:
	@test -x bin/pidash || (echo 'bin/pidash is missing: run "make build" first'; exit 1)
	go test -tags integration -count=1 -timeout 30m ./test/integration/

# Drives the real pages with the buttons of a TV remote. See web/e2e/.
e2e:
	@test -x bin/pidash || (echo 'bin/pidash is missing: run "make build" first'; exit 1)
	node --test web/e2e/*.test.cjs

# Takes the screenshots of the project page (site/img) again, from the real
# pages. Needs python3 with numpy and Pillow for the sample pictures.
site-shots:
	@test -x bin/pidash || (echo 'bin/pidash is missing: run "make build" first'; exit 1)
	cd web && node ../scripts/site-shots.cjs

# Makes the dashboard to try on the project page (site/demo) again: the real
# pages, and a recording of what the Pi would answer. Needs the same.
site-demo:
	@test -x bin/pidash || (echo 'bin/pidash is missing: run "make build" first'; exit 1)
	node scripts/site-demo.cjs

dist: build-web
	scripts/dist.sh $(VERSION)

# Publishing is one command: it checks the tree, tags it and pushes the tag.
# The Release workflow on GitHub does the rest.
release:
	@echo "$(VERSION)" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$$' || (echo "usage: make release VERSION=v0.2.0"; exit 1)
	@test -z "$$(git status --porcelain)" || (echo "commit or stash your changes first"; exit 1)
	@! git rev-parse -q --verify "refs/tags/$(VERSION)" >/dev/null || (echo "tag $(VERSION) already exists"; exit 1)
	$(MAKE) lint test
	git tag -a "$(VERSION)" -m "PiDash $(VERSION)"
	git push origin "$(VERSION)"
	@echo
	@echo "Tag $(VERSION) pushed. GitHub Actions is now building the release:"
	@echo "  https://github.com/DarioRomano/PiDash/actions"

clean:
	rm -rf bin dist web/dist/*
	@touch web/dist/.gitkeep
