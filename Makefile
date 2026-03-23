# 根目录入口：实际构建逻辑在 Makefile.megadrive.emscripten
.PHONY: all clean serve help

all:
	@$(MAKE) -f Makefile.megadrive.emscripten

clean:
	@$(MAKE) -f Makefile.megadrive.emscripten clean

serve:
	@cd web && python3 -m http.server 8080

help:
	@$(MAKE) -f Makefile.megadrive.emscripten help
