/**
 * Snes9x — Emscripten 宿主层（非 libretro 前端）
 * 通过 stub environment + 回调驱动已有 libretro.cpp 中的核心逻辑。
 */

#include <SDL.h>
#include <emscripten.h>

#include <cstring>
#include <cstdlib>
#include <cstdio>
#include <cstdint>
#include <vector>

#include "libretro.h"
#include "snes9x.h"
#include "memmap.h"
#include "gfx.h"
#include "ppu.h"

extern struct SLineMatrixData LineMatrixData[240];
extern uint8 LineRegBGMODE[240];
extern uint8 LineRegTM[240];
extern uint8 LineRegTS[240];
extern uint8 LineRegSETINI[240];
extern uint8 LineRegCGWSEL[240];
extern uint8 LineRegCGADSUB[240];

#define SOUND_FREQUENCY 32040
#define SOUND_SAMPLES_SIZE 2048
#define MAX_FB_W 512
#define MAX_FB_H 478

/** 调试图集：前 512 个 4bpp 图块（每块 32 字节），与 MD 侧 512 块量级类似 */
#define SNES_GFX_ATLAS_TILES 512

/** BG 地图预览：32×28 个图块项（与常见 224 行可视区接近），不含卷轴/Offset/Mosaic */
#define SNES_BG_PREVIEW_MAP_W 32
#define SNES_BG_PREVIEW_MAP_H 28

#define SNES_TILE_PLUS(t, x) (((t) & 0xfc00u) | (((t) + (uint16_t)(x)) & 0x3ffu))

static int g_emulator_ok = 0;
static int g_rom_loaded = 0;
static uint16_t g_pad0 = 0;
/** 1：不向 SDL 缓冲写入采样（控制区「静音」） */
static volatile int g_audio_muted = 0;

static uint16_t g_rgb565_copy[MAX_FB_W * MAX_FB_H];
static int g_fb_w = SNES_WIDTH;
static int g_fb_h = SNES_HEIGHT;
static int g_fb_pitch = SNES_WIDTH * 2;

static struct {
    char *buffer;
    char *current_pos;
    int current_emulated_samples;
} sdl_audio;

static void sdl_sound_callback(void *, Uint8 *stream, int len)
{
    if (sdl_audio.current_emulated_samples < len) {
        memset(stream, 0, (size_t)len);
        return;
    }
    memcpy(stream, sdl_audio.buffer, (size_t)len);
    sdl_audio.current_emulated_samples -= len;
    memmove(sdl_audio.buffer, sdl_audio.buffer + len, (size_t)sdl_audio.current_emulated_samples);
    sdl_audio.current_pos = sdl_audio.buffer + sdl_audio.current_emulated_samples;
}

static int sdl_sound_init(void)
{
    SDL_AudioSpec want;

    if (SDL_InitSubSystem(SDL_INIT_AUDIO) < 0) {
        fprintf(stderr, "[Snes9x-Wasm] SDL audio init failed: %s\n", SDL_GetError());
        return 0;
    }

    want.freq = SOUND_FREQUENCY;
    want.format = AUDIO_S16SYS;
    want.channels = 2;
    want.samples = (Uint16)SOUND_SAMPLES_SIZE;
    want.callback = sdl_sound_callback;
    want.userdata = nullptr;

    if (SDL_OpenAudio(&want, nullptr) < 0) {
        fprintf(stderr, "[Snes9x-Wasm] SDL_OpenAudio failed: %s\n", SDL_GetError());
        return 0;
    }

    const int n = SOUND_SAMPLES_SIZE * 2 * (int)sizeof(short) * 32;
    sdl_audio.buffer = (char *)malloc((size_t)n);
    if (!sdl_audio.buffer) {
        return 0;
    }
    sdl_audio.current_emulated_samples = 0;
    sdl_audio.current_pos = sdl_audio.buffer;
    memset(sdl_audio.buffer, 0, (size_t)n);
    SDL_PauseAudio(0);
    return 1;
}

static void snes_cg555_to_rgba(uint16_t w, uint8_t *rgba)
{
	uint16_t c = w & 0x7fffu;
	unsigned r = (unsigned)(c & 0x1fu) * 255u / 31u;
	unsigned g = (unsigned)((c >> 5) & 0x1fu) * 255u / 31u;
	unsigned b = (unsigned)((c >> 10) & 0x1fu) * 255u / 31u;
	rgba[0] = (uint8_t)r;
	rgba[1] = (uint8_t)g;
	rgba[2] = (uint8_t)b;
	rgba[3] = 255;
}

static void snes_put_pixel0_rgba(int px, int py, uint8_t *d)
{
	const bool on = (((px ^ py) & 1) != 0);
	const uint8_t v = on ? 52u : 28u;
	d[0] = d[1] = d[2] = v;
	d[3] = 255;
}

/* SNES 4bpp 平面格式：每行 2 字节 plane0/1 + 偏移 16 的 plane2/3 */
static void snes_decode_tile4_vram(uint32_t vram_byte, uint8_t *out /* 64 × 0..15 */)
{
	memset(out, 0, 64);
	if (vram_byte > 0x10000u - 32u) {
		return;
	}
	const uint8_t *tp = Memory.VRAM + vram_byte;
	for (int y = 0; y < 8; y++) {
		uint8_t b0 = tp[y * 2 + 0];
		uint8_t b1 = tp[y * 2 + 1];
		uint8_t b2 = tp[y * 2 + 16];
		uint8_t b3 = tp[y * 2 + 17];
		for (int x = 0; x < 8; x++) {
			const int sh = 7 - x;
			int p = (b0 >> sh) & 1;
			p |= ((b1 >> sh) & 1) << 1;
			p |= ((b2 >> sh) & 1) << 2;
			p |= ((b3 >> sh) & 1) << 3;
			out[y * 8 + x] = (uint8_t)p;
		}
	}
}

/* SNES 2bpp：每行 2 字节 plane0/1 */
static void snes_decode_tile2_vram(uint32_t vram_byte, uint8_t *out /* 64 × 0..3 */)
{
	memset(out, 0, 64);
	if (vram_byte > 0x10000u - 16u) {
		return;
	}
	const uint8_t *tp = Memory.VRAM + vram_byte;
	for (int y = 0; y < 8; y++) {
		uint8_t b0 = tp[y * 2 + 0];
		uint8_t b1 = tp[y * 2 + 1];
		for (int x = 0; x < 8; x++) {
			const int sh = 7 - x;
			int p = (b0 >> sh) & 1;
			p |= ((b1 >> sh) & 1) << 1;
			out[y * 8 + x] = (uint8_t)p;
		}
	}
}

/* SNES 8bpp：每行 8 个 plane，步进同 ConvertTile8 */
static void snes_decode_tile8_vram(uint32_t vram_byte, uint8_t *out /* 64 × 0..255 */)
{
	memset(out, 0, 64);
	if (vram_byte > 0x10000u - 64u) {
		return;
	}
	const uint8_t *tp = Memory.VRAM + vram_byte;
	for (int y = 0; y < 8; y++) {
		uint8_t b0 = tp[y * 2 + 0];
		uint8_t b1 = tp[y * 2 + 1];
		uint8_t b2 = tp[y * 2 + 16];
		uint8_t b3 = tp[y * 2 + 17];
		uint8_t b4 = tp[y * 2 + 32];
		uint8_t b5 = tp[y * 2 + 33];
		uint8_t b6 = tp[y * 2 + 48];
		uint8_t b7 = tp[y * 2 + 49];
		for (int x = 0; x < 8; x++) {
			const int sh = 7 - x;
			int p = (b0 >> sh) & 1;
			p |= ((b1 >> sh) & 1) << 1;
			p |= ((b2 >> sh) & 1) << 2;
			p |= ((b3 >> sh) & 1) << 3;
			p |= ((b4 >> sh) & 1) << 4;
			p |= ((b5 >> sh) & 1) << 5;
			p |= ((b6 >> sh) & 1) << 6;
			p |= ((b7 >> sh) & 1) << 7;
			out[y * 8 + x] = (uint8_t)p;
		}
	}
}

static void snes_swap_u16(uint16_t *a, uint16_t *b)
{
	uint16_t t = *a;
	*a = *b;
	*b = t;
}

/* 与 READ_WORD 等价，但仅按字节偏移读 VRAM，避免未对齐或指针对算术的歧义 */
static uint16_t snes_vram_read_le16_at(unsigned off)
{
	if (off + 2u > 0x10000u) {
		return 0;
	}
	const uint8_t *b = Memory.VRAM + off;
	return (uint16_t)b[0] | ((uint16_t)b[1] << 8);
}

static uint16_t *snes_bg_map_sc_ptr(int bg, int which /*0..3*/)
{
	uint16_t *SC0 = (uint16_t *)&Memory.VRAM[PPU.BG[bg].SCBase << 1];
	uint16_t *SC1 = (PPU.BG[bg].SCSize & 1) ? SC0 + 1024 : SC0;
	if (SC1 >= (uint16_t *)(Memory.VRAM + 0x10000)) {
		SC1 -= 0x8000;
	}
	uint16_t *SC2 = (PPU.BG[bg].SCSize & 2) ? SC1 + 1024 : SC0;
	if (SC2 >= (uint16_t *)(Memory.VRAM + 0x10000)) {
		SC2 -= 0x8000;
	}
	uint16_t *SC3 = (PPU.BG[bg].SCSize & 1) ? SC2 + 1024 : SC2;
	if (SC3 >= (uint16_t *)(Memory.VRAM + 0x10000)) {
		SC3 -= 0x8000;
	}
	switch (which) {
	case 0: return SC0;
	case 1: return SC1;
	case 2: return SC2;
	default: return SC3;
	}
}

static uint16_t snes_bg_map_read_word(int bg, unsigned mx, unsigned my)
{
	uint16_t *SC0 = snes_bg_map_sc_ptr(bg, 0);
	uint16_t *SC1 = snes_bg_map_sc_ptr(bg, 1);
	uint16_t *SC2 = snes_bg_map_sc_ptr(bg, 2);
	uint16_t *SC3 = snes_bg_map_sc_ptr(bg, 3);

	uint16_t *b1, *b2;
	if (my & 0x20u) {
		b1 = SC2;
		b2 = SC3;
	} else {
		b1 = SC0;
		b2 = SC1;
	}
	b1 += (my & 0x1fu) << 5;
	b2 += (my & 0x1fu) << 5;

	const bool big = PPU.BG[bg].BGSize != 0;
	uint16_t *t;
	if (!big) {
		if (mx >= 32u) {
			t = b2 + (mx & 0x1fu);
		} else {
			t = b1 + mx;
		}
	} else {
		if (mx & 0x20u) {
			t = b2 + (mx & 0x1fu);
		} else {
			t = b1 + mx;
		}
	}
	const size_t off = (size_t)((const uint8_t *)t - Memory.VRAM);
	return snes_vram_read_le16_at((unsigned)off);
}

static uint32_t snes_bg_chr_vram(int bg, uint16_t tileword, int depth_bits)
{
	const int shift = (depth_bits == 8) ? 6 : (depth_bits == 4) ? 5 : 4;
	uint32_t addr = ((uint32_t)PPU.BG[bg].NameBase << 1) + (((uint32_t)tileword & 0x3ffu) << shift);
	return addr & 0xffffu;
}

static void snes_decode_tile_for_depth(uint32_t vram_byte, int depth_bits, uint8_t *out64)
{
	if (depth_bits == 8) {
		snes_decode_tile8_vram(vram_byte, out64);
	} else if (depth_bits == 4) {
		snes_decode_tile4_vram(vram_byte, out64);
	} else {
		snes_decode_tile2_vram(vram_byte, out64);
	}
}

static void snes_put_tile_pixel_rgba(uint16_t tilew, uint8_t pi, int depth_bits, unsigned start_pal,
	int px, int py, uint8_t *d)
{
	if (pi == 0) {
		snes_put_pixel0_rgba(px, py, d);
		return;
	}
	unsigned ci;
	if (depth_bits == 8) {
		ci = (unsigned)pi;
	} else if (depth_bits == 4) {
		ci = start_pal + (((unsigned)(tilew >> 10) & 7u) << 4) + ((unsigned)pi & 15u);
	} else {
		ci = start_pal + (((unsigned)(tilew >> 10) & 3u) << 2) + ((unsigned)pi & 3u);
	}
	snes_cg555_to_rgba(PPU.CGDATA[ci & 255u], d);
}

static void snes_blit_decoded_tile_rgba(const uint8_t *pix64, uint16_t tilew, int depth_bits, unsigned start_pal,
	uint8_t *dst, int stride_bytes, int ox, int oy)
{
	const bool fh = (tilew & H_FLIP) != 0;
	const bool fv = (tilew & V_FLIP) != 0;
	for (int y = 0; y < 8; y++) {
		const int sy = fv ? (7 - y) : y;
		for (int x = 0; x < 8; x++) {
			const int sx = fh ? (7 - x) : x;
			uint8_t *d = dst + (oy + y) * stride_bytes + (ox + x) * 4;
			snes_put_tile_pixel_rgba(tilew, pix64[sy * 8 + sx], depth_bits, start_pal, ox + x, oy + y, d);
		}
	}
}

static void snes_render_bg_subtile(int bg, uint16_t subw, int depth_bits, unsigned start_pal,
	uint8_t *dst, int stride_bytes, int ox, int oy)
{
	uint8_t raw[64];
	snes_decode_tile_for_depth(snes_bg_chr_vram(bg, subw, depth_bits), depth_bits, raw);
	snes_blit_decoded_tile_rgba(raw, subw, depth_bits, start_pal, dst, stride_bytes, ox, oy);
}

static void snes_subtiles_for_meta16(uint16_t W, uint16_t *tl, uint16_t *tr, uint16_t *bl, uint16_t *br)
{
	uint16_t a = SNES_TILE_PLUS(W, 0);
	uint16_t b = SNES_TILE_PLUS(W, 1);
	uint16_t c = SNES_TILE_PLUS(W, 16);
	uint16_t d = SNES_TILE_PLUS(W, 17);
	if (W & V_FLIP) {
		snes_swap_u16(&a, &c);
		snes_swap_u16(&b, &d);
	}
	if (W & H_FLIP) {
		snes_swap_u16(&a, &b);
		snes_swap_u16(&c, &d);
	}
	*tl = a;
	*tr = b;
	*bl = c;
	*br = d;
}

/* 返回 0 有效；-1 无；-3 Mode7 非 BG1；-4 Mode7 的 BG1（单独 Mode7 预览区） */
static int snes_bg_depth_for_layer(int bg, int *depth_bits, unsigned *start_pal)
{
	if (bg < 0 || bg > 3) {
		return -1;
	}
	const int m = PPU.BGMode;
	*start_pal = 0;
	switch (m) {
	case 0:
		{
			static const unsigned sp[4] = {0, 32, 64, 96};
			*depth_bits = 2;
			*start_pal = sp[bg];
			return 0;
		}
	case 1:
		if (bg == 3) {
			return -1;
		}
		if (bg == 2) {
			*depth_bits = 2;
			return 0;
		}
		*depth_bits = 4;
		return 0;
	case 2:
	case 4:
		if (bg > 1) {
			return -1;
		}
		if (m == 4 && bg == 1) {
			*depth_bits = 2;
			return 0;
		}
		*depth_bits = (m == 4 && bg == 0) ? 8 : 4;
		return 0;
	case 3:
		if (bg > 1) {
			return -1;
		}
		*depth_bits = (bg == 0) ? 8 : 4;
		return 0;
	case 5:
		if (bg > 1) {
			return -1;
		}
		*depth_bits = (bg == 0) ? 4 : 2;
		return 0;
	case 6:
		if (bg != 0) {
			return -1;
		}
		*depth_bits = 4;
		return 0;
	case 7:
		/* BG1（bg==0）为 Mode7 层：不在 BG 条带渲染，由独立 emulator_render_mode7_screen_rgba 提供 */
		return (bg == 0) ? -4 : -3;
	default:
		*depth_bits = 4;
		return 0;
	}
}

static void snes_fill_solid_rgba(uint8_t *dst, int w, int h, int stride, uint8_t r, uint8_t g, uint8_t b)
{
	for (int y = 0; y < h; y++) {
		uint8_t *row = dst + y * stride;
		for (int x = 0; x < w; x++) {
			row[x * 4 + 0] = r;
			row[x * 4 + 1] = g;
			row[x * 4 + 2] = b;
			row[x * 4 + 3] = 255;
		}
	}
}

/* 与 tileimpl.h DrawMode7 中 CLIP_10_BIT_SIGNED 一致 */
static int snes_m7_clip10(int a)
{
	return ((a & 0x2000) != 0) ? (a | ~0x3ff) : (a & 0x3ff);
}

static void snes_fb565_to_rgba(uint16_t pixel, uint8_t *d)
{
	unsigned r = ((unsigned)(pixel >> 11) & 0x1Fu) * 255u / 31u;
	unsigned g = ((unsigned)(pixel >> 5) & 0x3Fu) * 255u / 63u;
	unsigned b = ((unsigned)pixel & 0x1Fu) * 255u / 31u;
	d[0] = (uint8_t)r;
	d[1] = (uint8_t)g;
	d[2] = (uint8_t)b;
	d[3] = 255;
}

static void snes_mode7_byte_to_rgba(uint8_t pb, int px, int py, uint8_t *rgba)
{
	const uint8_t pix = (uint8_t)(pb & 0xffu);
	if (pix == 0) {
		snes_put_pixel0_rgba(px, py, rgba);
		return;
	}
	if (Memory.FillRAM[0x2130] & 1) {
		snes_fb565_to_rgba(DirectColourMaps[0][pix], rgba);
	} else {
		snes_cg555_to_rgba(PPU.CGDATA[pix], rgba);
	}
}

/* Mode7 取图素：与 tileimpl.h DrawTileNormal Mode7 分支一致 */
static bool snes_mode7_fetch_map_pixel(int X, int Y, uint8_t *bout)
{
	uint8_t *VRAM1 = Memory.VRAM + 1;

	/* $211A bit6-7=0（含 1 归一成 0）：硬件对图块坐标做 10 位环绕，不是“越界即透明” */
	if (!PPU.Mode7Repeat) {
		const int xw = X & 0x3ff;
		const int yw = Y & 0x3ff;
		uint8_t *TileData = VRAM1 + (Memory.VRAM[((yw & ~7) << 5) + ((xw >> 2) & ~1)] << 7);
		*bout = *(TileData + ((yw & 7) << 4) + ((xw & 7) << 1));
		return true;
	}
	if (((X | Y) & ~0x3ff) == 0) {
		const int xw = X & 0x3ff;
		const int yw = Y & 0x3ff;
		uint8_t *TileData = VRAM1 + (Memory.VRAM[((yw & ~7) << 5) + ((xw >> 2) & ~1)] << 7);
		*bout = *(TileData + ((yw & 7) << 4) + ((xw & 7) << 1));
		return true;
	}
	if (PPU.Mode7Repeat == 3) {
		*bout = *(VRAM1 + ((Y & 7) << 4) + ((X & 7) << 1));
		return true;
	}
	return false;
}

/* 屏幕 (sx,sy) + 该行矩阵 → 图块空间坐标 */
static void snes_mode7_screen_to_map_xy(int sx, int sy, const struct SLineMatrixData *l, int *Xout, int *Yout)
{
	const int32_t HOffset = ((int32_t)l->M7HOFS << 19) >> 19;
	const int32_t VOffset = ((int32_t)l->M7VOFS << 19) >> 19;
	const int32_t CentreX = ((int32_t)l->CentreX << 19) >> 19;
	const int32_t CentreY = ((int32_t)l->CentreY << 19) >> 19;

	const int starty = PPU.Mode7VFlip ? (255 - (sy + 1)) : (sy + 1);

	const int yy = snes_m7_clip10((int)(VOffset - CentreY));
	const int BB = ((l->MatrixB * starty) & ~63) + ((l->MatrixB * yy) & ~63) + (int)(CentreX << 8);
	const int DD = ((l->MatrixD * starty) & ~63) + ((l->MatrixD * yy) & ~63) + (int)(CentreY << 8);

	const int startx0 = PPU.Mode7HFlip ? 255 : 0;
	const int aa = PPU.Mode7HFlip ? -(int)l->MatrixA : (int)l->MatrixA;
	const int cc = PPU.Mode7HFlip ? -(int)l->MatrixC : (int)l->MatrixC;

	const int xx = snes_m7_clip10((int)(HOffset - CentreX));
	const int AA = l->MatrixA * startx0 + ((l->MatrixA * xx) & ~63) + sx * aa;
	const int CC = l->MatrixC * startx0 + ((l->MatrixC * xx) & ~63) + sx * cc;

	*Xout = (AA + BB) >> 8;
	*Yout = (CC + DD) >> 8;
}

/* 读档后偶发 LineMatrixData 尚未更新：回退到当前 PPU 矩阵，避免 Mode7 预览整块失效。 */
static bool snes_mode7_line_matrix_valid(const struct SLineMatrixData *l)
{
	if (!l) {
		return false;
	}
	return (l->MatrixA != 0 || l->MatrixB != 0 || l->MatrixC != 0 || l->MatrixD != 0);
}

/** Mode7「屏幕」预览：每扫描线用 LineMatrixData[sy]（含 HDMA 改矩阵） */
static int snes_render_mode7_screen_rgba(uint8_t *dst, int stride_bytes, int w, int h, int dst_size)
{
	if (!dst || w < 1 || h < 1) {
		return -1;
	}
	const int max_line = 239;
	const int hh = (h > max_line + 1) ? (max_line + 1) : h;
	const int need = w * hh * 4;
	if (stride_bytes < w * 4 || dst_size < need) {
		return -1;
	}
	for (int sy = 0; sy < hh; sy++) {
		const struct SLineMatrixData *l = &LineMatrixData[sy];
		struct SLineMatrixData fallback;
		if (!snes_mode7_line_matrix_valid(l)) {
			fallback.MatrixA = PPU.MatrixA;
			fallback.MatrixB = PPU.MatrixB;
			fallback.MatrixC = PPU.MatrixC;
			fallback.MatrixD = PPU.MatrixD;
			fallback.CentreX = PPU.CentreX;
			fallback.CentreY = PPU.CentreY;
			fallback.M7HOFS = PPU.M7HOFS;
			fallback.M7VOFS = PPU.M7VOFS;
			l = &fallback;
		}
		for (int sx = 0; sx < w; sx++) {
			int X, Y;
			snes_mode7_screen_to_map_xy(sx, sy, l, &X, &Y);
			uint8_t *d = dst + sy * stride_bytes + sx * 4;
			uint8_t pb;
			if (snes_mode7_fetch_map_pixel(X, Y, &pb)) {
				snes_mode7_byte_to_rgba(pb, sx, sy, d);
			} else {
				snes_put_pixel0_rgba(sx, sy, d);
			}
		}
	}
	return 0;
}

/** 未变形平面图：128×128 字符格，每格取该 8×8 区中心像素的 Mode7 图素（坐标 0..1023） */
#define SNES_M7_PLAN_W 128
#define SNES_M7_PLAN_H 128

static int snes_render_mode7_plan_rgba(uint8_t *dst, int stride_bytes, int dst_size)
{
	const int w = SNES_M7_PLAN_W;
	const int h = SNES_M7_PLAN_H;
	const int need = w * h * 4;
	if (!dst || stride_bytes < w * 4 || dst_size < need) {
		return -1;
	}
	for (int ty = 0; ty < h; ty++) {
		for (int tx = 0; tx < w; tx++) {
			const int X = tx * 8 + 4;
			const int Y = ty * 8 + 4;
			uint8_t *d = dst + ty * stride_bytes + tx * 4;
			uint8_t pb;
			if (X <= 1023 && Y <= 1023 && snes_mode7_fetch_map_pixel(X, Y, &pb)) {
				snes_mode7_byte_to_rgba(pb, tx, ty, d);
			} else {
				snes_put_pixel0_rgba(tx, ty, d);
			}
		}
	}
	return 0;
}

static int snes_render_bg_preview_internal(int bg, uint8_t *dst, int dst_stride_bytes, int dst_size)
{
	if (!dst || bg < 0 || bg > 3) {
		return -1;
	}
	int depth_bits;
	unsigned start_pal;
	const int st = snes_bg_depth_for_layer(bg, &depth_bits, &start_pal);
	if (st == -1 || st == -3 || st == -4) {
		return -1;
	}

	const int cell = PPU.BG[bg].BGSize ? 16 : 8;
	const int out_w = SNES_BG_PREVIEW_MAP_W * cell;
	const int out_h = SNES_BG_PREVIEW_MAP_H * cell;
	const int need = out_w * out_h * 4;
	if (dst_stride_bytes < out_w * 4 || dst_size < need) {
		return -1;
	}

	/* 不透明底色：全 0 的 RGBA 在 canvas 上 alpha=0，叠在黑色背景上会整屏发黑 */
	snes_fill_solid_rgba(dst, out_w, out_h, dst_stride_bytes, 28, 28, 36);

	for (unsigned my = 0; my < (unsigned)SNES_BG_PREVIEW_MAP_H; my++) {
		for (unsigned mx = 0; mx < (unsigned)SNES_BG_PREVIEW_MAP_W; mx++) {
			const uint16_t W = snes_bg_map_read_word(bg, mx, my);
			const int ox = (int)mx * cell;
			const int oy = (int)my * cell;
			if (!PPU.BG[bg].BGSize) {
				snes_render_bg_subtile(bg, W, depth_bits, start_pal, dst, dst_stride_bytes, ox, oy);
			} else {
				uint16_t tl, tr, bl, br;
				snes_subtiles_for_meta16(W, &tl, &tr, &bl, &br);
				snes_render_bg_subtile(bg, tl, depth_bits, start_pal, dst, dst_stride_bytes, ox, oy);
				snes_render_bg_subtile(bg, tr, depth_bits, start_pal, dst, dst_stride_bytes, ox + 8, oy);
				snes_render_bg_subtile(bg, bl, depth_bits, start_pal, dst, dst_stride_bytes, ox, oy + 8);
				snes_render_bg_subtile(bg, br, depth_bits, start_pal, dst, dst_stride_bytes, ox + 8, oy + 8);
			}
		}
	}
	return 0;
}

#define SNES_OBJ_PREVIEW_CELL 16
#define SNES_OBJ_PREVIEW_COLS 16
#define SNES_OBJ_PREVIEW_ROWS 8

static void snes_render_obj_cell(int slot, uint8_t *cell_dst, int cell_stride)
{
	for (int y = 0; y < SNES_OBJ_PREVIEW_CELL; y++) {
		uint8_t *row = cell_dst + y * cell_stride;
		for (int x = 0; x < SNES_OBJ_PREVIEW_CELL; x++) {
			row[x * 4 + 0] = 28;
			row[x * 4 + 1] = 28;
			row[x * 4 + 2] = 36;
			row[x * 4 + 3] = 255;
		}
	}
	if (slot < 0 || slot >= 128) {
		return;
	}
	/* 以 OAMData 为准：与 $2104 写入一致；PPU.OBJ[] 在部分路径下可能与 RAM 中 OAM 不同步 */
	const int oam_b = slot * 4;
	const uint8_t b2 = PPU.OAMData[oam_b + 2];
	const uint8_t b3 = PPU.OAMData[oam_b + 3];
	const uint16_t name = (uint16_t)((uint16_t)b2 | (((uint16_t)(b3 & 1u)) << 8));
	const uint8_t pal = (uint8_t)((b3 >> 1) & 7u);

	const uint32_t chr9 = (uint32_t)name & 0x1ffu;
	uint32_t vram = (uint32_t)PPU.OBJNameBase + (chr9 << 5);
	if (name & 0x100u) {
		vram += (uint32_t)PPU.OBJNameSelect;
	}
	vram &= 0xffffu;

	uint8_t raw[64];
	snes_decode_tile4_vram(vram, raw);

	const int scale = SNES_OBJ_PREVIEW_CELL / 8;
	for (int y = 0; y < 8; y++) {
		for (int x = 0; x < 8; x++) {
			const uint8_t pi = raw[y * 8 + x];
			for (int dy = 0; dy < scale; dy++) {
				for (int dx = 0; dx < scale; dx++) {
					uint8_t *d = cell_dst + (y * scale + dy) * cell_stride + (x * scale + dx) * 4;
					if (pi == 0) {
						snes_put_pixel0_rgba(x * scale + dx, y * scale + dy, d);
					} else {
						const unsigned ci = 128u + ((unsigned)(pal & 7u) << 4) + ((unsigned)pi & 15u);
						snes_cg555_to_rgba(PPU.CGDATA[ci & 255u], d);
					}
				}
			}
		}
	}
}

static int snes_render_obj_preview_internal(uint8_t *dst, int dst_stride_bytes, int dst_size)
{
	const int out_w = SNES_OBJ_PREVIEW_COLS * SNES_OBJ_PREVIEW_CELL;
	const int out_h = SNES_OBJ_PREVIEW_ROWS * SNES_OBJ_PREVIEW_CELL;
	const int need = out_w * out_h * 4;
	if (!dst || dst_stride_bytes < out_w * 4 || dst_size < need) {
		return -1;
	}
	for (int r = 0; r < SNES_OBJ_PREVIEW_ROWS; r++) {
		for (int c = 0; c < SNES_OBJ_PREVIEW_COLS; c++) {
			const int slot = r * SNES_OBJ_PREVIEW_COLS + c;
			uint8_t *cell = dst + r * SNES_OBJ_PREVIEW_CELL * dst_stride_bytes + c * SNES_OBJ_PREVIEW_CELL * 4;
			snes_render_obj_cell(slot, cell, dst_stride_bytes);
		}
	}
	return 0;
}

/* OBJ 层（整屏）调试：按 OAM 屏幕坐标绘制每个精灵“首字符”8x8，透明背景 */
static void snes_obj_dims_for_slot(int slot, int *w, int *h)
{
	int sw = 8, sh = 8, lw = 16, lh = 16;
	switch (PPU.OBJSizeSelect) {
	case 0: sw = 8;  sh = 8;  lw = 16; lh = 16; break;
	case 1: sw = 8;  sh = 8;  lw = 32; lh = 32; break;
	case 2: sw = 8;  sh = 8;  lw = 64; lh = 64; break;
	case 3: sw = 16; sh = 16; lw = 32; lh = 32; break;
	case 4: sw = 16; sh = 16; lw = 64; lh = 64; break;
	case 5: sw = 32; sh = 32; lw = 64; lh = 64; break;
	case 6: sw = 16; sh = 32; lw = 32; lh = 64; break;
	case 7: sw = 16; sh = 32; lw = 32; lh = 32; break;
	default: break;
	}
	const bool large = !!PPU.OBJ[slot].Size;
	*w = large ? lw : sw;
	*h = large ? lh : sh;
}

static int snes_render_obj_layer_internal(uint8_t *dst, int dst_stride_bytes, int out_w, int out_h, int dst_size)
{
	const int need = out_w * out_h * 4;
	if (!dst || out_w <= 0 || out_h <= 0 || dst_stride_bytes < out_w * 4 || dst_size < need) {
		return -1;
	}

	memset(dst, 0, (size_t)need);
	const int rw = (int)IPPU.RenderedScreenWidth;
	const int rh = (int)IPPU.RenderedScreenHeight;
	const int ox = (rw > 0 && rw <= out_w) ? ((out_w - rw) / 2) : 0;
	const int oy = (rh > 0 && rh <= out_h) ? ((out_h - rh) / 2) : 0;

	for (int s = 0; s < 128; s++) {
		int ow, oh;
		snes_obj_dims_for_slot(s, &ow, &oh);

		int sx = (int)PPU.OBJ[s].HPos;
		if (sx == -256) {
			sx = 256;
		}
		sx += ox;
		const int sy = (int)((uint8_t)PPU.OBJ[s].VPos) + oy;
		if (sx <= -ow || sx >= out_w || sy <= -oh || sy >= out_h) {
			continue;
		}

		const uint16_t name = PPU.OBJ[s].Name;
		const uint8_t pal = PPU.OBJ[s].Palette & 7u;
		const bool hflip = !!PPU.OBJ[s].HFlip;
		const bool vflip = !!PPU.OBJ[s].VFlip;

		const int tiles_w = ow >> 3;
		const int base_name_lo = (int)(name & 0x0f);
		const int name_hi = (int)(name & 0x1f0);

		for (int y = 0; y < oh; y++) {
			/* 与 gfx.cpp/DrawOBJS 相同：VFlip 在此处用 width 参与异或 */
			const int line = vflip ? (y ^ (ow - 1)) : y;
			const int dy = sy + y;
			if (dy < 0 || dy >= out_h) {
				continue;
			}

			const int base_tile = (((line << 1) + (name_hi & 0xf0)) & 0xf0) | (name_hi & 0x100);
			const int tile_line = line & 7;
			int tile_x = base_name_lo;
			int tile_inc = 1;
			if (hflip) {
				tile_x = (tile_x + tiles_w - 1) & 0x0f;
				tile_inc = -1;
			}

			for (int txi = 0; txi < tiles_w; txi++) {
				const int tile_num = (base_tile | (tile_x & 0x0f)) & 0x1ff;
				uint32_t vram = (uint32_t)PPU.OBJNameBase + ((uint32_t)tile_num << 5);
				if (tile_num & 0x100) {
					vram += (uint32_t)PPU.OBJNameSelect;
				}
				vram &= 0xffffu;

				uint8_t raw[64];
				snes_decode_tile4_vram(vram, raw);

				for (int x8 = 0; x8 < 8; x8++) {
					const int dx = sx + txi * 8 + x8;
					const int sx8 = hflip ? (7 - x8) : x8;
					const uint8_t pi = raw[tile_line * 8 + sx8];
					if (pi == 0 || dx < 0 || dx >= out_w) {
						continue;
					}
					const unsigned ci = 128u + ((unsigned)pal << 4) + ((unsigned)pi & 15u);
					uint8_t *d = dst + dy * dst_stride_bytes + dx * 4;
					snes_cg555_to_rgba(PPU.CGDATA[ci & 255u], d);
					d[3] = 255;
				}

				tile_x = (tile_x + tile_inc) & 0x0f;
			}
		}
	}
	return 0;
}

static void audio_batch_enqueue(const int16_t *data, size_t frames)
{
    const int bytes = (int)(frames * 2 * sizeof(int16_t));
    if (bytes <= 0 || !data) {
        return;
    }
    if (g_audio_muted) {
        return;
    }
    SDL_LockAudio();
    while (sdl_audio.current_emulated_samples + bytes > (int)(SOUND_SAMPLES_SIZE * 2 * sizeof(short) * 30)) {
        /* 丢弃最旧数据，避免无限堆积 */
        if (sdl_audio.current_emulated_samples < 512) {
            break;
        }
        memmove(sdl_audio.buffer, sdl_audio.buffer + 512,
                (size_t)(sdl_audio.current_emulated_samples - 512));
        sdl_audio.current_emulated_samples -= 512;
        sdl_audio.current_pos = sdl_audio.buffer + sdl_audio.current_emulated_samples;
    }
    memcpy(sdl_audio.current_pos, data, (size_t)bytes);
    sdl_audio.current_pos += bytes;
    sdl_audio.current_emulated_samples += bytes;
    SDL_UnlockAudio();
}

static void video_refresh(const void *data, unsigned width, unsigned height, size_t pitch)
{
    if (!data || width > MAX_FB_W || height > MAX_FB_H || pitch < width * 2) {
        return;
    }
    g_fb_w = (int)width;
    g_fb_h = (int)height;
    g_fb_pitch = (int)pitch;
    const uint8_t *src = (const uint8_t *)data;
    for (int y = 0; y < g_fb_h; y++) {
        memcpy((uint8_t *)g_rgb565_copy + y * g_fb_w * 2, src + y * pitch, (size_t)(g_fb_w * 2));
    }
}

static void input_poll_stub(void) {}

static int16_t input_state(unsigned port, unsigned device, unsigned, unsigned id)
{
    if (port != 0 || device != RETRO_DEVICE_JOYPAD) {
        return 0;
    }
    const uint16_t s = g_pad0;
    switch (id) {
    case RETRO_DEVICE_ID_JOYPAD_LEFT:
        return (s & 0x0004) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_RIGHT:
        return (s & 0x0008) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_UP:
        return (s & 0x0001) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_DOWN:
        return (s & 0x0002) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_B:
        return (s & 0x0010) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_Y:
        return (s & 0x0020) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_SELECT:
        return (s & 0x0040) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_START:
        return (s & 0x0080) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_A:
        return (s & 0x0100) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_X:
        return (s & 0x0200) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_L:
        return (s & 0x0400) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_R:
        return (s & 0x0800) ? 1 : 0;
    default:
        return 0;
    }
}

static size_t audio_batch(const int16_t *data, size_t frames)
{
    audio_batch_enqueue(data, frames);
    return frames;
}

static bool env_cb(unsigned cmd, void *data)
{
    static const char dir_dot[] = ".";

    switch (cmd) {
    case RETRO_ENVIRONMENT_SET_SUBSYSTEM_INFO:
    case RETRO_ENVIRONMENT_SET_CONTROLLER_INFO:
    case RETRO_ENVIRONMENT_SET_INPUT_DESCRIPTORS:
    case RETRO_ENVIRONMENT_SET_VARIABLES:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_INTL:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_DISPLAY:
    case RETRO_ENVIRONMENT_SET_GEOMETRY:
    case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO:
    case RETRO_ENVIRONMENT_SET_PERFORMANCE_LEVEL:
    case RETRO_ENVIRONMENT_SET_SUPPORT_ACHIEVEMENTS:
    case RETRO_ENVIRONMENT_SET_SUPPORT_NO_GAME:
    case RETRO_ENVIRONMENT_SET_MESSAGE:
    case RETRO_ENVIRONMENT_SET_ROTATION:
        return true;

    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_LIBRETRO_PATH:
        *reinterpret_cast<const char **>(data) = dir_dot;
        return true;

    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
        return false;

    case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION:
        *reinterpret_cast<unsigned *>(data) = 0;
        return false;

    case RETRO_ENVIRONMENT_GET_LANGUAGE:
        *reinterpret_cast<unsigned *>(data) = RETRO_LANGUAGE_ENGLISH;
        return true;

    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: {
        enum retro_pixel_format *fmt = reinterpret_cast<enum retro_pixel_format *>(data);
        if (*fmt == RETRO_PIXEL_FORMAT_RGB565) {
            return true;
        }
        return false;
    }

    case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE:
        return false;

    case RETRO_ENVIRONMENT_GET_AUDIO_VIDEO_ENABLE: {
        int *flags = reinterpret_cast<int *>(data);
        *flags = 1 | 2 | 4;
        return true;
    }

    case RETRO_ENVIRONMENT_GET_OVERSCAN: {
        bool *b = reinterpret_cast<bool *>(data);
        *b = false;
        return true;
    }

    case RETRO_ENVIRONMENT_GET_CAN_DUPE: {
        bool *b = reinterpret_cast<bool *>(data);
        *b = false;
        return true;
    }

    default:
        return false;
    }
}

static void register_callbacks_and_init_core(void)
{
    retro_set_environment(env_cb);
    retro_set_video_refresh(video_refresh);
    retro_set_audio_sample_batch(audio_batch);
    retro_set_input_poll(input_poll_stub);
    retro_set_input_state(input_state);
    retro_init();
}

extern "C" {

EMSCRIPTEN_KEEPALIVE
int emulator_init(void)
{
    if (g_emulator_ok) {
        return 0;
    }

    if (SDL_Init(SDL_INIT_VIDEO) < 0) {
        fprintf(stderr, "[Snes9x-Wasm] SDL_Init failed: %s\n", SDL_GetError());
        return -1;
    }

    if (!sdl_sound_init()) {
        fprintf(stderr, "[Snes9x-Wasm] Audio init failed\n");
        return -1;
    }

    register_callbacks_and_init_core();
    g_emulator_ok = 1;
    return 0;
}

EMSCRIPTEN_KEEPALIVE
void emulator_set_audio_muted(int muted)
{
	g_audio_muted = muted ? 1 : 0;
	SDL_LockAudio();
	sdl_audio.current_emulated_samples = 0;
	sdl_audio.current_pos = sdl_audio.buffer;
	if (sdl_audio.buffer) {
		const int n = SOUND_SAMPLES_SIZE * 2 * (int)sizeof(short) * 32;
		memset(sdl_audio.buffer, 0, (size_t)n);
	}
	SDL_UnlockAudio();
}

EMSCRIPTEN_KEEPALIVE
void emulator_set_input(int port, uint16_t state)
{
    if (port == 0) {
        g_pad0 = state;
    }
}

EMSCRIPTEN_KEEPALIVE
int emulator_load_rom(uint8_t *data, int size, const char *filename)
{
    if (!g_emulator_ok || !data || size <= 0) {
        return -1;
    }

    if (g_rom_loaded) {
        retro_deinit();
        register_callbacks_and_init_core();
        g_rom_loaded = 0;
    }

    static char path_buf[1024];
    const char *base = (filename && filename[0]) ? filename : "game.sfc";
    snprintf(path_buf, sizeof(path_buf), "/mem/%s", base);

    struct retro_game_info gi = {};
    gi.path = path_buf;
    gi.data = data;
    gi.size = (size_t)size;
    gi.meta = nullptr;

    if (!retro_load_game(&gi)) {
        fprintf(stderr, "[Snes9x-Wasm] retro_load_game failed\n");
        return -1;
    }

    g_rom_loaded = 1;
    return 0;
}

EMSCRIPTEN_KEEPALIVE
void emulator_run_frame(void)
{
    if (!g_emulator_ok || !g_rom_loaded) {
        return;
    }
    retro_run();
}

EMSCRIPTEN_KEEPALIVE
void emulator_reset(void)
{
    if (g_rom_loaded) {
        retro_reset();
    }
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_blit_width(void)
{
    return g_fb_w > 0 ? g_fb_w : SNES_WIDTH;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_blit_height(void)
{
    return g_fb_h > 0 ? g_fb_h : SNES_HEIGHT;
}

EMSCRIPTEN_KEEPALIVE
void emulator_copy_frame_rgba(uint8_t *dst, int dst_stride_bytes)
{
    int bw;
    int bh;
    int y;
    int x;

    if (!dst || g_fb_w < 1 || g_fb_h < 1) {
        return;
    }
    bw = g_fb_w;
    bh = g_fb_h;
    if (dst_stride_bytes < bw * 4) {
        return;
    }

    for (y = 0; y < bh; y++) {
        const uint8_t *src_row = (const uint8_t *)g_rgb565_copy + y * bw * 2;
        uint8_t *d = dst + y * dst_stride_bytes;
        for (x = 0; x < bw; x++) {
            uint16_t pixel = (uint16_t)src_row[x * 2] | ((uint16_t)src_row[x * 2 + 1] << 8);
            unsigned r = ((pixel >> 11) & 0x1F) * 255 / 31;
            unsigned g = ((pixel >> 5) & 0x3F) * 255 / 63;
            unsigned b = (pixel & 0x1F) * 255 / 31;
            d[0] = (uint8_t)r;
            d[1] = (uint8_t)g;
            d[2] = (uint8_t)b;
            d[3] = 255;
            d += 4;
        }
    }
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_state_size(void)
{
    if (!g_rom_loaded) {
        return 0;
    }
    return (int)retro_serialize_size();
}

EMSCRIPTEN_KEEPALIVE
int emulator_save_state(uint8_t *dst, int dst_size)
{
    if (!dst || dst_size <= 0 || !g_rom_loaded) {
        return -1;
    }
    const size_t need = retro_serialize_size();
    if (need == 0 || (size_t)dst_size < need) {
        return -1;
    }
    if (!retro_serialize(dst, need)) {
        return -1;
    }
    return (int)need;
}

/* LineMatrixData 由 RenderLine 在每帧填充，不在存档里；读档后若不跑满帧，预览仍用旧矩阵或全 0。 */
static void snes_sync_line_matrix_from_ppu_mode7(void)
{
	if (PPU.BGMode != 7) {
		return;
	}
	for (int i = 0; i < 240; i++) {
		struct SLineMatrixData *p = &LineMatrixData[i];
		p->MatrixA = PPU.MatrixA;
		p->MatrixB = PPU.MatrixB;
		p->MatrixC = PPU.MatrixC;
		p->MatrixD = PPU.MatrixD;
		p->CentreX = PPU.CentreX;
		p->CentreY = PPU.CentreY;
		p->M7HOFS = PPU.M7HOFS;
		p->M7VOFS = PPU.M7VOFS;
	}
}

EMSCRIPTEN_KEEPALIVE
int emulator_load_state(const uint8_t *src, int src_size)
{
    if (!src || src_size <= 0 || !g_rom_loaded) {
        return -1;
    }
    if (!retro_unserialize(src, (size_t)src_size)) {
        return -1;
    }
    snes_sync_line_matrix_from_ppu_mode7();
    return 0;
}

/* 调试用：PPU / IPPU / 关键 IO 寄存器（文本由前端展示） */
EMSCRIPTEN_KEEPALIVE
int emulator_fill_debug_text(char *buf, int buf_size)
{
	if (!buf || buf_size < 512 || !g_rom_loaded) {
		return -1;
	}

	const uint8_t *io = Memory.FillRAM;
	snprintf(buf, (size_t)buf_size,
		 "Frame #%u  Blit %dx%d  Rendered %dx%d\n"
		 "PPU BGMode=%u Bright=%u ScreenH=%u Mosaic=%u\n"
		 "VMA.Addr=$%04X INIDISP=$%02X OBSEL=$%02X\n"
		 "BGMODE(IO)=$%02X MOSAIC=$%02X SETINI=$%02X\n"
		 "BG1SC=$%02X BG2SC=$%02X BG3SC=$%02X BG4SC=$%02X\n"
		 "BG12NBA=$%02X BG34NBA=$%02X\n"
		 "OAMADD L/H=$%02X/$%02X TM=$%02X TS=$%02X CGADD=$%02X\n"
		 "W12=$%02X W34=$%02X WOBJ=$%02X TMW=$%02X TSW=$%02X\n"
		 "CGWSEL=$%02X CGADSUB=$%02X COLDATA=$%02X\n"
		 "CGRAM[0..3]=%04X %04X %04X %04X",
		 (unsigned)IPPU.FrameCount,
		 g_fb_w, g_fb_h,
		 (int)IPPU.RenderedScreenWidth, (int)IPPU.RenderedScreenHeight,
		 (unsigned)PPU.BGMode, (unsigned)PPU.Brightness, (unsigned)PPU.ScreenHeight, (unsigned)PPU.Mosaic,
		 (unsigned)PPU.VMA.Address,
		 io[0x2100], io[0x2101],
		 io[0x2105], io[0x2106], io[0x2133],
		 io[0x2107], io[0x2108], io[0x2109], io[0x210a],
		 io[0x210b], io[0x210c],
		 io[0x2102], io[0x2103], io[0x212c], io[0x212d], 		 io[0x2121],
		 io[0x2123], io[0x2124], io[0x2125], io[0x212e], io[0x212f],
		 io[0x2130], io[0x2131], io[0x2132],
		 (unsigned)PPU.CGDATA[0], (unsigned)PPU.CGDATA[1], (unsigned)PPU.CGDATA[2], (unsigned)PPU.CGDATA[3]);

	if (PPU.BGMode == 7) {
		const size_t n = strlen(buf);
		int line = ((int)PPU.ScreenHeight > 1) ? ((int)PPU.ScreenHeight / 2) : 112;
		if (line < 0) {
			line = 0;
		}
		if (line > 239) {
			line = 239;
		}
		const struct SLineMatrixData *L = &LineMatrixData[line];
		if (buf_size > (int)(n + 320)) {
			const unsigned extbg = (unsigned)((io[0x2133] >> 6) & 1u);
			const unsigned m7bg2_main = (unsigned)((io[0x212c] >> 1) & 1u);
			const unsigned m7bg2_sub = (unsigned)((io[0x212d] >> 1) & 1u);
			snprintf(buf + n, (size_t)buf_size - n,
				      "\nM7 $211A=%02X SETINI.EXTBG=%u BG2(main/sub)=%u/%u $2130=%02X\n"
				      "HF=%d VF=%d R=%u\n"
				      "L%d A=%d B=%d C=%d D=%d CX=%d CY=%d HO=%d VO=%d",
				      io[0x211a], extbg, m7bg2_main, m7bg2_sub, io[0x2130],
				      (int)PPU.Mode7HFlip, (int)PPU.Mode7VFlip, (unsigned)PPU.Mode7Repeat,
				      line,
				      (int)L->MatrixA, (int)L->MatrixB, (int)L->MatrixC, (int)L->MatrixD,
				      (int)L->CentreX, (int)L->CentreY, (int)L->M7HOFS, (int)L->M7VOFS);
		}

		const size_t n2 = strlen(buf);
		if (buf_size > (int)(n2 + 260)) {
			const int y0 = 0;
			const int y1 = 56;
			const int y2 = 112;
			const int y3 = 168;
			const int y4 = 223;
			int c_bg = -1, c_tm = -1, c_ts = -1, c_si = -1;
			for (int i = 1; i <= 223; i++) {
				if (c_bg < 0 && LineRegBGMODE[i] != LineRegBGMODE[0]) c_bg = i;
				if (c_tm < 0 && LineRegTM[i] != LineRegTM[0]) c_tm = i;
				if (c_ts < 0 && LineRegTS[i] != LineRegTS[0]) c_ts = i;
				if (c_si < 0 && LineRegSETINI[i] != LineRegSETINI[0]) c_si = i;
			}
			snprintf(buf + n2, (size_t)buf_size - n2,
			         "\nLineRegs BG@0/56/112/168/223=%02X/%02X/%02X/%02X/%02X"
			         "\nTM   @0/56/112/168/223=%02X/%02X/%02X/%02X/%02X"
			         "\nTS   @0/56/112/168/223=%02X/%02X/%02X/%02X/%02X"
			         "\nSETI @0/56/112/168/223=%02X/%02X/%02X/%02X/%02X"
			         "\nHDMA变更首行 BG=%d TM=%d TS=%d SETI=%d",
			         LineRegBGMODE[y0], LineRegBGMODE[y1], LineRegBGMODE[y2], LineRegBGMODE[y3], LineRegBGMODE[y4],
			         LineRegTM[y0], LineRegTM[y1], LineRegTM[y2], LineRegTM[y3], LineRegTM[y4],
			         LineRegTS[y0], LineRegTS[y1], LineRegTS[y2], LineRegTS[y3], LineRegTS[y4],
			         LineRegSETINI[y0], LineRegSETINI[y1], LineRegSETINI[y2], LineRegSETINI[y3], LineRegSETINI[y4],
			         c_bg, c_tm, c_ts, c_si);
		}
	}
	return 0;
}

EMSCRIPTEN_KEEPALIVE
int emulator_copy_snes_cgram(uint8_t *dst, int dst_size)
{
	if (!dst || dst_size < 512 || !g_rom_loaded) {
		return -1;
	}
	memcpy(dst, PPU.CGDATA, 512);
	return 0;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_snes_pattern_atlas_width(int cols)
{
	if (cols < 1 || !g_rom_loaded) {
		return 0;
	}
	return cols * 8;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_snes_pattern_atlas_height(int cols)
{
	if (cols < 1 || !g_rom_loaded) {
		return 0;
	}
	const int rows = (SNES_GFX_ATLAS_TILES + cols - 1) / cols;
	return rows * 8;
}

EMSCRIPTEN_KEEPALIVE
int emulator_render_snes_vram_atlas_rgba(int cols, int pal_line, uint8_t *dst, int dst_size)
{
	if (!dst || cols < 1 || !g_rom_loaded) {
		return -1;
	}
	pal_line &= 7;
	const int rows = (SNES_GFX_ATLAS_TILES + cols - 1) / cols;
	const int w = cols * 8;
	const int h = rows * 8;
	const int need = w * h * 4;
	if (dst_size < need) {
		return -1;
	}

	uint8_t pix[64];
	const unsigned pal_base = (unsigned)(pal_line << 4);

	for (int t = 0; t < SNES_GFX_ATLAS_TILES; t++) {
		const uint32_t addr = (uint32_t)t * 32u;
		if (addr + 32u > 0x10000u) {
			break;
		}
		snes_decode_tile4_vram(addr, pix);
		const int tx = t % cols;
		const int ty = t / cols;
		for (int y = 0; y < 8; y++) {
			for (int x = 0; x < 8; x++) {
				const int pi = pix[y * 8 + x];
				uint8_t *d = dst + ((ty * 8 + y) * w + (tx * 8 + x)) * 4;
				if (pi == 0) {
					snes_put_pixel0_rgba(tx * 8 + x, ty * 8 + y, d);
				} else {
					const uint16_t cw = PPU.CGDATA[pal_base | (unsigned)(pi & 15)];
					snes_cg555_to_rgba(cw, d);
				}
			}
		}
	}
	return 0;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_snes_bg_preview_width(int bg)
{
	if (!g_rom_loaded || bg < 0 || bg > 3) {
		return 0;
	}
	int depth_bits;
	unsigned start_pal;
	const int st = snes_bg_depth_for_layer(bg, &depth_bits, &start_pal);
	if (st == -1 || st == -3 || st == -4) {
		return 0;
	}
	(void)depth_bits;
	(void)start_pal;
	const int cell = PPU.BG[bg].BGSize ? 16 : 8;
	return SNES_BG_PREVIEW_MAP_W * cell;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_snes_bg_preview_height(int bg)
{
	if (!g_rom_loaded || bg < 0 || bg > 3) {
		return 0;
	}
	int depth_bits;
	unsigned start_pal;
	const int st = snes_bg_depth_for_layer(bg, &depth_bits, &start_pal);
	if (st == -1 || st == -3 || st == -4) {
		return 0;
	}
	(void)depth_bits;
	(void)start_pal;
	const int cell = PPU.BG[bg].BGSize ? 16 : 8;
	return SNES_BG_PREVIEW_MAP_H * cell;
}

EMSCRIPTEN_KEEPALIVE
int emulator_render_snes_bg_preview_rgba(int bg, uint8_t *dst, int dst_size)
{
	if (!g_rom_loaded || !dst) {
		return -1;
	}
	const int w = emulator_get_snes_bg_preview_width(bg);
	const int h = emulator_get_snes_bg_preview_height(bg);
	if (w <= 0 || h <= 0) {
		return -1;
	}
	const int stride = w * 4;
	return snes_render_bg_preview_internal(bg, dst, stride, dst_size);
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_snes_obj_preview_width(void)
{
	return SNES_OBJ_PREVIEW_COLS * SNES_OBJ_PREVIEW_CELL;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_snes_obj_preview_height(void)
{
	return SNES_OBJ_PREVIEW_ROWS * SNES_OBJ_PREVIEW_CELL;
}

EMSCRIPTEN_KEEPALIVE
int emulator_render_snes_obj_preview_rgba(uint8_t *dst, int dst_size)
{
	if (!g_rom_loaded || !dst) {
		return -1;
	}
	const int w = emulator_get_snes_obj_preview_width();
	const int h = emulator_get_snes_obj_preview_height();
	const int need = w * h * 4;
	if (dst_size < need) {
		return -1;
	}
	return snes_render_obj_preview_internal(dst, w * 4, dst_size);
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_snes_obj_layer_width(void)
{
	if (!g_rom_loaded) {
		return 0;
	}
	const int w = g_fb_w > 0 ? g_fb_w : SNES_WIDTH;
	return (w > 0 && w <= MAX_FB_W) ? w : 256;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_snes_obj_layer_height(void)
{
	if (!g_rom_loaded) {
		return 0;
	}
	const int h = g_fb_h > 0 ? g_fb_h : SNES_HEIGHT;
	return (h > 0 && h <= MAX_FB_H) ? h : 224;
}

EMSCRIPTEN_KEEPALIVE
int emulator_render_snes_obj_layer_rgba(uint8_t *dst, int dst_size)
{
	if (!g_rom_loaded || !dst) {
		return -1;
	}
	const int w = emulator_get_snes_obj_layer_width();
	const int h = emulator_get_snes_obj_layer_height();
	return snes_render_obj_layer_internal(dst, w * 4, w, h, dst_size);
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_ppu_bg_mode(void)
{
	if (!g_rom_loaded) {
		return -1;
	}
	return (int)PPU.BGMode;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_mode7_plan_width(void)
{
	return g_rom_loaded ? SNES_M7_PLAN_W : 0;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_mode7_plan_height(void)
{
	return g_rom_loaded ? SNES_M7_PLAN_H : 0;
}

EMSCRIPTEN_KEEPALIVE
int emulator_render_mode7_plan_rgba(uint8_t *dst, int dst_size)
{
	if (!g_rom_loaded || !dst) {
		return -1;
	}
	const int w = SNES_M7_PLAN_W;
	const int h = SNES_M7_PLAN_H;
	const int need = w * h * 4;
	if (dst_size < need) {
		return -1;
	}
	return snes_render_mode7_plan_rgba(dst, w * 4, dst_size);
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_mode7_screen_width(void)
{
	if (!g_rom_loaded) {
		return 0;
	}
	return SNES_BG_PREVIEW_MAP_W * 8;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_mode7_screen_height(void)
{
	if (!g_rom_loaded) {
		return 0;
	}
	return SNES_BG_PREVIEW_MAP_H * 8;
}

EMSCRIPTEN_KEEPALIVE
int emulator_render_mode7_screen_rgba(uint8_t *dst, int dst_size)
{
	if (!g_rom_loaded || !dst) {
		return -1;
	}
	const int w = SNES_BG_PREVIEW_MAP_W * 8;
	const int h = SNES_BG_PREVIEW_MAP_H * 8;
	const int need = w * h * 4;
	if (dst_size < need) {
		return -1;
	}
	return snes_render_mode7_screen_rgba(dst, w * 4, w, h, dst_size);
}

}

int main(int, char **)
{
    return 0;
}
