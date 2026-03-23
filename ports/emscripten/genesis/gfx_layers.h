#ifndef GFX_LAYERS_H
#define GFX_LAYERS_H

#ifdef EMSCRIPTEN_GFX_LAYERS

int emscripten_gfx_layers_md_mode5(void);

void emscripten_gfx_layers_capture_row_ab(int line, const unsigned char *plane_b, const unsigned char *plane_aw, int w);

void emscripten_gfx_layers_capture_bg_merged(int line, const unsigned char *src, int w);

void emscripten_gfx_layers_capture_after_sprites(int line, const unsigned char *src, int w);

void emscripten_gfx_copy_layer_rgba(int layer, unsigned char *dst, int stride_bytes);

#endif /* EMSCRIPTEN_GFX_LAYERS */

#endif
