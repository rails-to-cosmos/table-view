EMACS ?= emacs

LISP_CORE   := src/lisp/table-view
WEB_DIR     := src/js
WEB_TSC     := npx --yes --package typescript@5.9.3 tsc
WEB_CONFIG  := src/ts/tsconfig.json
WEB_ESBUILD := npx --yes --package esbuild@0.25.10 esbuild
WEB_BUILD   = $(WEB_TSC) -p $(WEB_CONFIG) && $(WEB_ESBUILD) src/ts/table-view.ts \
                --bundle --format=iife --target=es2020 --charset=utf8 \
                --banner:js='/*! Generated script. Edit src/ts/ and run make web-build. */'
NATIVE_DIR  := src/haskell
EL          := $(LISP_CORE)/table-view.el
EL_LOAD     := -L $(LISP_CORE)
TEST        := tests/lisp/table-view-test.el

.PHONY: all test compile web-build web-check web-perf elisp-check typecheck check clean native-window dist

all: compile test

test:
	$(EMACS) -Q -batch $(EL_LOAD) -l $(TEST) -f ert-run-tests-batch-and-exit

compile:
	$(EMACS) -Q -batch $(EL_LOAD) -f batch-byte-compile $(EL)

web-build:
	$(WEB_BUILD) --outfile=$(WEB_DIR)/table-view.js

web-check:
	@set -e; \
	  tmp=$$(mktemp -d); \
	  trap 'rm -f "$$tmp/table-view.js"; rmdir "$$tmp"' EXIT; \
	  $(WEB_BUILD) --outfile="$$tmp/table-view.js"; \
	  cmp -s $(WEB_DIR)/table-view.js "$$tmp/table-view.js" || \
	    { echo "Renderer output differs. Run make web-build." >&2; exit 1; }
	$(WEB_TSC) --strict --noEmit --target ES2020 --lib ES2020,DOM $(WEB_DIR)/table-view.d.ts tests/js/renderer-types.ts
	node tests/js/renderer-api.cjs $(WEB_DIR)/table-view.js

web-perf:
	node $(WEB_DIR)/perf-driver.js

elisp-check:
	@trap 'rm -f $(EL:.el=.elc)' EXIT; \
	  $(EMACS) -Q -batch $(EL_LOAD) --eval '(setq byte-compile-error-on-warn t)' \
	    -f batch-byte-compile $(EL)

typecheck: elisp-check web-check

check: typecheck test

clean:
	rm -f *.elc $(EL:.el=.elc) $(TEST:.el=.elc)
	rm -rf dist $(NATIVE_DIR)/dist-newstyle

GIR ?= /usr/share/gir-1.0:$(CURDIR)/$(NATIVE_DIR)/vendored/gir
HASKELL_GI_GIR_SEARCH_PATH ?= $(GIR)

native-window:
	cd $(NATIVE_DIR) && HASKELL_GI_GIR_SEARCH_PATH="$(HASKELL_GI_GIR_SEARCH_PATH)" \
	  cabal build exe:table-view-window

dist: native-window
	@mkdir -p dist/emacs dist/web dist/native-window
	cp -f $(EL) dist/emacs/table-view.el
	cp -f $(WEB_DIR)/table-view.js dist/web/table-view.js
	@set -e; \
	  bin=$$(cd $(NATIVE_DIR) && HASKELL_GI_GIR_SEARCH_PATH="$(HASKELL_GI_GIR_SEARCH_PATH)" \
	        cabal list-bin -v0 exe:table-view-window); \
	  cp -f "$$bin" dist/native-window/table-view-window; \
	  cp -f $(WEB_DIR)/table-view.js dist/native-window/table-view.js; \
	  echo ">> dist/: emacs web native-window"

.PHONY: major minor patch build rev bump-version
major: BUMP := major
minor: BUMP := minor
patch: BUMP := patch
build: BUMP := build
rev:   BUMP := rev
major minor patch build rev: bump-version

bump-version:
	@set -e; \
	cur=`sed -n 's/^;; Version: *\([0-9.]*\)$$/\1/p' "$(EL)"`; \
	printf '%s\n' "$$cur" | grep -Eq '^[0-9]+(\.[0-9]+){2}(\.[0-9]+\.[0-9]{8}\.[0-9]+)?$$' || { echo "error: could not read version from package header"; exit 1; }; \
	set -- `echo "$$cur" | tr '.' ' '`; \
	maj=$${1:-0}; min=$${2:-0}; pat=$${3:-0}; bld=$${4:-0}; olddate=$${5:-0}; rev=$${6:-0}; \
	today=`date +%Y%m%d`; \
	case "$(BUMP)" in \
	  major) maj=$$((maj+1)); min=0; pat=0; bld=0; rev=0 ;; \
	  minor) min=$$((min+1)); pat=0; bld=0; rev=0 ;; \
	  patch) pat=$$((pat+1)); bld=0; rev=0 ;; \
	  build) bld=$$((bld+1)); rev=0 ;; \
	  rev)   if [ "$$olddate" = "$$today" ]; then rev=$$((rev+1)); else rev=0; fi ;; \
	  *) echo "usage: make major|minor|patch|build|rev"; exit 1 ;; \
	esac; \
	new="$$maj.$$min.$$pat.$$bld.$$today.$$rev"; \
	export NEW_VERSION="$$new"; \
	perl -pi -e \
	  's/^(;; Version: )[0-9][0-9.]*/$$1.$$ENV{NEW_VERSION}/e' "$(EL)"; \
	perl -pi -e \
	  's{(!\[Version\]\(https://img\.shields\.io/badge/version-)[0-9.]+(?=-176B62\.svg\))}{$$1.$$ENV{NEW_VERSION}}e' README.md; \
	echo "$(EL): $$cur -> $$new"

ELPA_TOOLS ?= $(abspath ../elpa)
-include $(ELPA_TOOLS)/package.mk

FOURMOLU_VERSION := 0.17.0.0
HLINT_VERSION := 3.8
STYLE_BUILD := dist-newstyle/style
STYLE_BIN := $(abspath $(STYLE_BUILD)/bin-$(FOURMOLU_VERSION)-$(HLINT_VERSION))
HASKELL_SOURCES = $(sort $(shell find $(NATIVE_DIR)/app $(NATIVE_DIR)/src -type f \( -name '*.hs' -o -name '*.lhs' -o -name '*.hsc' \)))

.PHONY: style-tools format format-check haskell-lint style-check
style-tools:
	cabal install --project-file=cabal.project.style --builddir="$(STYLE_BUILD)" --independent-goals \
		--installdir="$(STYLE_BIN)" --install-method=copy --overwrite-policy=always \
		fourmolu-$(FOURMOLU_VERSION) hlint-$(HLINT_VERSION)

haskell-lint:
	"$(STYLE_BIN)/hlint" -j4 $(HASKELL_SOURCES)
	"$(STYLE_BIN)/hlint" --cpp-define=NATIVE_WINDOW=1 $(NATIVE_DIR)/src/TableView/Window.hs

format:
	python3 tools/format-haskell "$(STYLE_BIN)/fourmolu" inplace $(HASKELL_SOURCES)

format-check:
	python3 tools/format-haskell "$(STYLE_BIN)/fourmolu" check $(HASKELL_SOURCES)

style-check: haskell-lint format-check
