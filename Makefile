# HMP native apps. Thin front end: every target calls a script in native_glue/scripts. GNU make + POSIX sh.
.DEFAULT_GOAL := help
S := native_glue/scripts
.PHONY: help all windows linux install-bin publish check bin-check filetypes clean distclean
help:
	@sh $(S)/help.sh
all: windows linux
windows:
	@sh $(S)/build.sh windows
linux:
	@sh $(S)/build.sh linux
install-bin publish:
	@sh $(S)/install-bin.sh
check:
	@sh $(S)/check.sh
bin-check:
	@sh $(S)/bin-check.sh
filetypes:
	@sh $(S)/filetypes.sh
clean distclean:
	rm -rf native_glue/build/* && touch native_glue/build/.gitkeep
