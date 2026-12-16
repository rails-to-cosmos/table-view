EMACS ?= emacs

LISP_CORE   := src/lisp/table-view
LISP_NATIVE := src/lisp/table-view-native
RUST_DIR    := src/rust/tvx
WEB_DIR     := src/js
NATIVE_DIR  := src/haskell
EL          := $(LISP_CORE)/table-view.el $(LISP_NATIVE)/table-view-native.el
EL_LOAD     := -L $(LISP_CORE) -L $(LISP_NATIVE)
TEST        := $(addprefix tests/lisp/,table-view-test.el table-view-native-test.el)

.PHONY: all test compile web-check web-perf elisp-check typecheck check clean native-window dist

all: compile test

test:
	@echo "ert: core + native (native tests needing the tvx binary skip when it is absent)"
	$(EMACS) -Q -batch $(EL_LOAD) $(addprefix -l ,$(TEST)) -f ert-run-tests-batch-and-exit

compile:
	$(EMACS) -Q -batch $(EL_LOAD) -f batch-byte-compile $(EL)

web-check:
	cd $(WEB_DIR) && npx --yes -p typescript tsc -p jsconfig.json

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

GIR        := $(CURDIR)/$(NATIVE_DIR)/vendored/gir

native-window:
	cd $(NATIVE_DIR) && HASKELL_GI_GIR_SEARCH_PATH=$(GIR) \
	  cabal build exe:table-view-window

dist: native-window
	@mkdir -p dist/emacs dist/web dist/native-window
	cp -f $(LISP_CORE)/table-view.el dist/emacs/table-view.el
	cp -f $(WEB_DIR)/table-view.js dist/web/table-view.js
	@set -e; \
	  bin=`cd $(NATIVE_DIR) && HASKELL_GI_GIR_SEARCH_PATH=$(GIR) \
	        cabal list-bin -v0 exe:table-view-window`; \
	  cp -f "$$bin" dist/native-window/table-view-window; \
	  cp -f $(WEB_DIR)/table-view.js dist/native-window/table-view.js; \
	  echo ">> dist/: emacs web native-window"

.PHONY: major minor patch bump-version
major: BUMP := major
minor: BUMP := minor
patch: BUMP := patch
major minor patch: bump-version

bump-version:
	@set -e; \
	cur=`sed -n 's/^;; Version: \([0-9.]*\)/\1/p' $(LISP_CORE)/table-view.el`; \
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
	sed -i.bump-version -E "s/^;; Version: [0-9.]+/;; Version: $$new/" $(EL); \
	sed -i.bump-version -E "s/\(table-view \"[0-9.]+\"\)/(table-view \"$$new\")/" $(LISP_NATIVE)/table-view-native.el; \
	sed -i.bump-version -E "s/^version = \"[0-9.]+\"/version = \"$$new\"/" $(RUST_DIR)/Cargo.toml; \
	sed -i.bump-version -E '/^name = "tvx"$$/{n;s/^version = "[0-9.]+"/version = "'"$$new"'"/;}' $(RUST_DIR)/Cargo.lock; \
	rm -f $(addsuffix .bump-version,$(EL) $(RUST_DIR)/Cargo.toml $(RUST_DIR)/Cargo.lock); \
	echo "table-view: $$cur -> $$new"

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
