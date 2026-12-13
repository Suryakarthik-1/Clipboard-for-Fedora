.PHONY: test pack shell-test

BUNDLE := dist/clipman@suryakarthik-1.github.io.shell-extension.zip
SCHEMA := schemas/org.gnome.shell.extensions.clipman.gschema.xml

test:
	node --test tests/history.test.js
	gjs -m tests/storage.js
	glib-compile-schemas --strict --dry-run extension/schemas

pack:
	mkdir -p dist
	gnome-extensions pack --force --out-dir="$(CURDIR)/dist" --extra-source=history.js --extra-source=storage.js --schema="$(SCHEMA)" extension

shell-test: pack
	dbus-run-session -- gnome-shell-test-tool --headless --disable-animations --extension="$(CURDIR)/$(BUNDLE)" "$(CURDIR)/tests/shell-smoke.js"
