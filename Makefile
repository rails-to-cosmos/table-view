EMACS ?= emacs

EL   := table-view.el table-view-native.el
TEST := table-view-test.el table-view-native-test.el

.PHONY: all test compile web-check web-perf elisp-check typecheck check clean native-window dist

all: compile test

test:
	@echo "ert: core + native (native tests needing the tvx binary skip when it is absent)"
	$(EMACS) -Q -batch -L . $(addprefix -l ,$(TEST)) -f ert-run-tests-batch-and-exit

compile:
	$(EMACS) -Q -batch -L . -f batch-byte-compile $(EL)

web-check:
	cd web && npx --yes -p typescript tsc -p jsconfig.json

web-perf:
	node web/perf-driver.js

elisp-check:
	@trap 'rm -f *.elc' EXIT; \
	  $(EMACS) -Q -batch -L . --eval '(setq byte-compile-error-on-warn t)' \
	    -f batch-byte-compile $(EL)

typecheck: elisp-check web-check

check: typecheck test

clean:
	rm -f *.elc
	rm -rf dist native-window/dist-newstyle

NATIVE_DIR := native-window
GIR        := $(CURDIR)/$(NATIVE_DIR)/vendored/gir

native-window:
	cd $(NATIVE_DIR) && HASKELL_GI_GIR_SEARCH_PATH=$(GIR) \
	  cabal build exe:table-view-window

dist: native-window
	@mkdir -p dist/emacs dist/web dist/native-window
	cp -f table-view.el     dist/emacs/table-view.el
	cp -f web/table-view.js dist/web/table-view.js
	@bin=`cd $(NATIVE_DIR) && HASKELL_GI_GIR_SEARCH_PATH=$(GIR) \
	        cabal list-bin -v0 exe:table-view-window`; \
	  cp -f "$$bin" dist/native-window/table-view-window; \
	  cp -f web/table-view.js dist/native-window/table-view.js; \
	  echo ">> dist/: emacs web native-window"

.PHONY: major minor patch bump-version
major: BUMP := major
minor: BUMP := minor
patch: BUMP := patch
major minor patch: bump-version

bump-version:
	@cur=`sed -n 's/^;; Version: \([0-9.]*\)/\1/p' table-view.el`; \
	test -n "$$cur" || { echo "error: could not read version from $(EL)"; exit 1; }; \
	set -- `echo "$$cur" | tr '.' ' '`; \
	maj=$${1:-0}; min=$${2:-0}; pat=$${3:-0}; \
	case "$(BUMP)" in \
	  major) maj=$$((maj+1)); min=0; pat=0 ;; \
	  minor) min=$$((min+1)); pat=0 ;; \
	  patch) pat=$$((pat+1)) ;; \
	  *) echo "usage: make major|minor|patch"; exit 1 ;; \
	esac; \
	new="$$maj.$$min.$$pat"; \
	sed -i -E "s/^;; Version: [0-9.]+/;; Version: $$new/" $(EL); \
	sed -i -E "s/\(table-view \"[0-9.]+\"\)/(table-view \"$$new\")/" table-view-native.el; \
	sed -i -E "s/^version = \"[0-9.]+\"/version = \"$$new\"/" native/tvx/Cargo.toml; \
	sed -i -E '/^name = \"tvx\"$$/{n;s/^version = \"[0-9.]+\"/version = \"'"$$new"'\"/;}' native/tvx/Cargo.lock; \
	echo "table-view: $$cur -> $$new"

ELPA_TOOLS ?= $(abspath ../elpa)
-include $(ELPA_TOOLS)/package.mk

FOURMOLU_VERSION := 0.17.0.0
HLINT_VERSION := 3.8
STYLE_BUILD := dist-newstyle/style
STYLE_BIN := $(abspath $(STYLE_BUILD)/bin-$(FOURMOLU_VERSION)-$(HLINT_VERSION))
HASKELL_SOURCES = $(filter %.hs %.lhs %.hsc,$(shell git ls-files -- native-window/app native-window/src))

.PHONY: style-tools format format-check haskell-lint style-check
style-tools:
	cabal install --project-file=cabal.project.style --builddir="$(STYLE_BUILD)" --independent-goals \
		--installdir="$(STYLE_BIN)" --install-method=copy --overwrite-policy=always \
		fourmolu-$(FOURMOLU_VERSION) hlint-$(HLINT_VERSION)

haskell-lint:
	"$(STYLE_BIN)/hlint" -j4 $(HASKELL_SOURCES)
	"$(STYLE_BIN)/hlint" --cpp-define=NATIVE_WINDOW=1 native-window/src/TableView/Window.hs

format:
	python3 tools/format-haskell "$(STYLE_BIN)/fourmolu" inplace $(HASKELL_SOURCES)

format-check:
	python3 tools/format-haskell "$(STYLE_BIN)/fourmolu" check $(HASKELL_SOURCES)

style-check: haskell-lint format-check
