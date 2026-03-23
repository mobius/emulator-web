/**
 * MD Mode5: capture Plane B, Plane A+Window, merged BG, sprite-only (diff) for Web debug UI.
 */
#ifdef EMSCRIPTEN_GFX_LAYERS

#include "shared.h"
#include "gfx_layers.h"
#include <string.h>

#define GFX_LW 720
#define GFX_LH 576

static uint8 buf_b[GFX_LW * GFX_LH];
static uint8 buf_aw[GFX_LW * GFX_LH];
static uint8 buf_bg[GFX_LW * GFX_LH];
static uint8 buf_after[GFX_LW * GFX_LH];
static uint8 buf_spr[GFX_LW * GFX_LH];

/* t40_mode: 0=0x40 按调色板实色, 1=0x40 全透明, 2=0x40 棋盘格（背景层） */
extern void emscripten_vdp_index_line_to_rgba(const uint8 *src, uint8 *dst, int w, int line_y, int t40_mode);

/* 与 vdp_ctrl 一致：MD Mode5 看 reg[1] bit2，不是 reg[12] bit2（隔行 IE2）。 */
int emscripten_gfx_layers_md_mode5(void)
{
    return (((system_hw & SYSTEM_PBC) == SYSTEM_MD) && (reg[1] & 0x04));
}

void emscripten_gfx_layers_capture_row_ab(int line, const uint8 *plane_b, const uint8 *plane_aw, int w)
{
    int y = line;
    if (y < 0 || y >= bitmap.viewport.h || w < 1 || w > GFX_LW) {
        return;
    }
    if (!emscripten_gfx_layers_md_mode5()) {
        return;
    }
    memcpy(&buf_b[y * GFX_LW], plane_b, (size_t)w);
    memcpy(&buf_aw[y * GFX_LW], plane_aw, (size_t)w);
}

void emscripten_gfx_layers_capture_bg_merged(int line, const uint8 *src, int w)
{
    int y = line;
    if (y < 0 || y >= bitmap.viewport.h || w < 1 || w > GFX_LW) {
        return;
    }
    memcpy(&buf_bg[y * GFX_LW], src, (size_t)w);
}

void emscripten_gfx_layers_capture_after_sprites(int line, const uint8 *src, int w)
{
    int y = line;
    int i;
    if (y < 0 || y >= bitmap.viewport.h || w < 1 || w > GFX_LW) {
        return;
    }
    memcpy(&buf_after[y * GFX_LW], src, (size_t)w);
    for (i = 0; i < w; i++) {
        uint8 pre = buf_bg[y * GFX_LW + i];
        uint8 post = src[i];
        buf_spr[y * GFX_LW + i] = (post != pre) ? post : 0x40;
    }
}

static const uint8 *layer_row(int layer, int y)
{
    switch (layer) {
        case 0: return &buf_b[y * GFX_LW];
        case 1: return &buf_aw[y * GFX_LW];
        case 2: return &buf_bg[y * GFX_LW];
        case 3: return &buf_spr[y * GFX_LW];
        default: return NULL;
    }
}

void emscripten_gfx_copy_layer_rgba(int layer, uint8 *dst, int stride_bytes)
{
    int w = bitmap.viewport.w;
    int h = bitmap.viewport.h;
    int y;

    if (!dst || w < 1 || h < 1 || stride_bytes < w * 4) {
        return;
    }

    if ((layer == 0 || layer == 1) && !emscripten_gfx_layers_md_mode5()) {
        for (y = 0; y < h; y++) {
            memset(dst + y * stride_bytes, 0, (size_t)(w * 4));
        }
        return;
    }

    for (y = 0; y < h; y++) {
        const uint8_t *row = layer_row(layer, y);
        if (!row) {
            return;
        }
        emscripten_vdp_index_line_to_rgba(row, dst + y * stride_bytes, w, y, (layer == 3) ? 1 : 2);
    }
}

#endif /* EMSCRIPTEN_GFX_LAYERS */
