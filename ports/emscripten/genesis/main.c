/**
 * Genesis Plus GX - Emscripten Platform Layer
 *
 * A simplified port of the SDL2 version for WebAssembly
 */

#include "SDL.h"
#include <emscripten.h>
#include <emscripten/html5.h>

#include "shared.h"
#include "config.h"

#define SOUND_FREQUENCY 48000
#define SOUND_SAMPLES_SIZE  2048
#define VIDEO_WIDTH  720
#define VIDEO_HEIGHT 576

/* Global state */
static int emulator_initialized = 0;
static int rom_loaded = 0;
static uint16_t input_state[2] = {0, 0};

/* Video - 16-bit RGB565 buffer (matches USE_16BPP_RENDERING) */
static uint16_t *screen_buffer = NULL;

/* Audio */
static short soundframe[SOUND_SAMPLES_SIZE];

/* SDL Audio */
static struct {
    char* buffer;
    char* current_pos;
    int current_emulated_samples;
} sdl_audio;

/* Forward declarations */
static void update_input(void);
static void sdl_sound_callback(void *userdata, Uint8 *stream, int len);
static int sdl_sound_init(void);
static void sdl_sound_update(int enabled);

/* Initialize the emulator */
EMSCRIPTEN_KEEPALIVE
int emulator_init(void) {
    if (emulator_initialized) {
        return 0;
    }

    printf("[Emulator] Initializing Genesis Plus GX...\n");

    /* Initialize SDL */
    if (SDL_Init(SDL_INIT_VIDEO | SDL_INIT_AUDIO) < 0) {
        fprintf(stderr, "[Emulator] SDL init failed: %s\n", SDL_GetError());
        return -1;
    }

    /* Set default configuration */
    set_config_defaults();

    /* Initialize audio */
    if (!sdl_sound_init()) {
        fprintf(stderr, "[Emulator] Audio init failed\n");
        return -1;
    }

    /* Allocate screen buffer (16-bit RGB565) */
    screen_buffer = (uint16_t *)malloc(VIDEO_WIDTH * VIDEO_HEIGHT * sizeof(uint16_t));
    if (!screen_buffer) {
        fprintf(stderr, "[Emulator] Out of memory\n");
        return -1;
    }
    memset(screen_buffer, 0, VIDEO_WIDTH * VIDEO_HEIGHT * sizeof(uint16_t));

    /* Initialize bitmap structure - point to our screen buffer */
    memset(&bitmap, 0, sizeof(t_bitmap));
    bitmap.width  = VIDEO_WIDTH;
    bitmap.height = VIDEO_HEIGHT;
    bitmap.pitch  = VIDEO_WIDTH * sizeof(uint16_t);  /* bytes per row */
    bitmap.data   = (uint8_t *)screen_buffer;
    bitmap.viewport.w = 320;
    bitmap.viewport.h = 224;
    bitmap.viewport.x = 0;
    bitmap.viewport.y = 0;
    bitmap.viewport.changed = 3;

    emulator_initialized = 1;
    printf("[Emulator] Initialized successfully\n");

    return 0;
}

/* Load ROM from memory (filename for extension: .smd / .gg / .mdx / etc.; may be NULL) */
EMSCRIPTEN_KEEPALIVE
int emulator_load_rom(uint8_t *data, int size, const char *filename) {
    if (!emulator_initialized) {
        fprintf(stderr, "[Emulator] Not initialized\n");
        return -1;
    }

    if (size <= 0 || size > MAXROMSIZE) {
        fprintf(stderr, "[Emulator] Invalid ROM size: %d\n", size);
        return -1;
    }

    printf("[Emulator] Loading ROM (%d bytes)...\n", size);

    if (!load_rom_from_memory(data, size, filename)) {
        fprintf(stderr, "[Emulator] load_rom_from_memory failed\n");
        return -1;
    }

    /* Blip buffers / resampler — required for FM+PSG (matches SDL2: after load_rom, before system_init) */
    if (audio_init(SOUND_FREQUENCY, 0) != 0) {
        fprintf(stderr, "[Emulator] audio_init failed\n");
        return -1;
    }

    system_init();
    system_reset();

    rom_loaded = 1;
    printf("[Emulator] ROM loaded successfully (system: %d)\n", system_hw);

    return 0;
}

/* Set input state */
EMSCRIPTEN_KEEPALIVE
void emulator_set_input(int port, uint16_t state) {
    if (port < 0 || port > 1) return;
    input_state[port] = state;
}

/* Update input from state */
static void update_input(void) {
    /* Clear input for port 0 */
    input.pad[0] = 0;

    /* Map bits to Genesis input constants */
    /* Bit mapping matches controller.js: */
    /* 0x01=UP, 0x02=DOWN, 0x04=LEFT, 0x08=RIGHT */
    /* 0x10=A, 0x20=B, 0x40=C, 0x80=START */

    if (input_state[0] & 0x01) input.pad[0] |= INPUT_UP;
    if (input_state[0] & 0x02) input.pad[0] |= INPUT_DOWN;
    if (input_state[0] & 0x04) input.pad[0] |= INPUT_LEFT;
    if (input_state[0] & 0x08) input.pad[0] |= INPUT_RIGHT;
    if (input_state[0] & 0x10) input.pad[0] |= INPUT_A;
    if (input_state[0] & 0x20) input.pad[0] |= INPUT_B;
    if (input_state[0] & 0x40) input.pad[0] |= INPUT_C;
    if (input_state[0] & 0x80) input.pad[0] |= INPUT_START;
}

/* Run a single frame */
EMSCRIPTEN_KEEPALIVE
void emulator_run_frame(void) {
    if (!emulator_initialized || !rom_loaded) {
        return;
    }

    /* Update input */
    update_input();

    /* Run one frame */
    if ((system_hw & SYSTEM_PBC) == SYSTEM_MD) {
        system_frame_gen(0);
    } else {
        system_frame_sms(0);
    }

    /* Update audio */
    sdl_sound_update(1);
}

/* Get screen buffer pointer (16-bit RGB565 data) */
EMSCRIPTEN_KEEPALIVE
uint8_t *emulator_get_screen_buffer(void) {
    return bitmap.data ? bitmap.data : (uint8_t *)screen_buffer;
}

/* Get current viewport info */
EMSCRIPTEN_KEEPALIVE
int emulator_get_viewport_width(void) {
    return bitmap.viewport.w;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_viewport_height(void) {
    return bitmap.viewport.h;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_viewport_x(void) {
    return bitmap.viewport.x;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_viewport_y(void) {
    return bitmap.viewport.y;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_screen_width(void) {
    return VIDEO_WIDTH;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_pitch(void) {
    return bitmap.pitch;
}

/* SDL2 sdl_video.srect: full frame from (0,0), size w+2*x by h+2*y (same as libretro update_viewport) */
EMSCRIPTEN_KEEPALIVE
int emulator_get_blit_width(void) {
    int w = bitmap.viewport.w + (bitmap.viewport.x * 2);
    if (w < 1) {
        w = bitmap.viewport.w;
    }
    if (w < 1) {
        w = 320;
    }
    if (w > bitmap.width) {
        w = bitmap.width;
    }
    return w;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_blit_height(void) {
    int h = bitmap.viewport.h + (bitmap.viewport.y * 2);
    if (h < 1) {
        h = bitmap.viewport.h;
    }
    if (h < 1) {
        h = 224;
    }
    if (h > bitmap.height) {
        h = bitmap.height;
    }
    return h;
}

/* Pack visible framebuffer to RGBA8888 (little-endian RGB565 source, same as JS blitter) */
EMSCRIPTEN_KEEPALIVE
void emulator_copy_frame_rgba(uint8_t *dst, int dst_stride_bytes) {
    int bw, bh, y, x;
    const uint8_t *base;
    const int src_pitch = bitmap.pitch;

    if (!dst || !bitmap.data || src_pitch < 2) {
        return;
    }

    bw = emulator_get_blit_width();
    bh = emulator_get_blit_height();
    if (dst_stride_bytes < bw * 4) {
        return;
    }

    base = bitmap.data;
    for (y = 0; y < bh; y++) {
        const uint8_t *src_row = base + y * src_pitch;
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

/* --- Graphics debug (VDP / viewport) for Web UI -------------------------------- */
EMSCRIPTEN_KEEPALIVE
int emulator_get_system_hw(void) {
    if (!emulator_initialized) {
        return -1;
    }
    return (int)system_hw;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_reg(int index) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    if (index < 0 || index >= 0x20) {
        return -1;
    }
    return (int)reg[index];
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_status(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)status;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_h_counter(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)h_counter;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_v_counter(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)v_counter;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_lines_per_frame(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)lines_per_frame;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_interlaced(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)interlaced;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_pal_video(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)vdp_pal;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_ntab(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)ntab;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_ntbb(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)ntbb;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_ntwb(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)ntwb;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_satb(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)satb;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_hscb(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)hscb;
}

EMSCRIPTEN_KEEPALIVE
int emulator_get_vdp_max_sprite_pixels(void) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    return (int)max_sprite_pixels;
}

/* CRAM 9-bit word -> RGB888（与 vdp 打包一致） */
static void emscripten_cram9_to_rgb888(uint16 w, uint8_t *r, uint8_t *g, uint8_t *b)
{
    unsigned v = (unsigned)w & 0x1FFu;
    unsigned rv = v & 7u;
    unsigned gv = (v >> 3) & 7u;
    unsigned bv = (v >> 6) & 7u;
    *r = (uint8_t)(rv * 255u / 7u);
    *g = (uint8_t)(gv * 255u / 7u);
    *b = (uint8_t)(bv * 255u / 7u);
}

EMSCRIPTEN_KEEPALIVE
int emulator_copy_cram(uint8_t *dst, int dst_size)
{
    if (!emulator_initialized || !rom_loaded || !dst || dst_size < 0x80) {
        return -1;
    }
    memcpy(dst, cram, 0x80);
    return 0;
}

/* Mode5 图案表基址（reg#4 高三位 × 8K），非 MD5 返回 -1 */
EMSCRIPTEN_KEEPALIVE
int emulator_get_pattern_table_base(void)
{
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }
    if (!(reg[1] & 0x04)) {
        return -1;
    }
    return (int)((reg[4] & 7) << 13);
}

/* 可展示的 8×8 图块数量（从图案基址到 VRAM 末尾，封顶 512），非 MD5 或非 MD 为 0 */
EMSCRIPTEN_KEEPALIVE
int emulator_get_pattern_atlas_tile_count(void)
{
    int pat_base;
    int space;
    int max_tiles;
    const int cap = 512;

    if (!emulator_initialized || !rom_loaded) {
        return 0;
    }
    if (!(reg[1] & 0x04)) {
        return 0;
    }
    if (((system_hw & SYSTEM_PBC) != SYSTEM_MD)) {
        return 0;
    }
    pat_base = (reg[4] & 7) << 13;
    space = 0x10000 - pat_base;
    if (space < 32) {
        return 0;
    }
    max_tiles = space / 32;
    return (max_tiles > cap) ? cap : max_tiles;
}

/*
 * 将图案表按 8×8 Mode5 图块解码为 RGBA（LSB_FIRST 与 vdp_render 一致）。
 * pal_line: 0..3，图块像素 nibble 取 CRAM 行 (pal_line<<4)|nibble。
 * cols: 每行图块数；stride_bytes >= cols*8*4；高度为 ceil(tiles/cols)*8 行。
 */
EMSCRIPTEN_KEEPALIVE
void emulator_render_pattern_atlas_rgba(uint8_t *dst, int stride_bytes, int cols, int pal_line)
{
    int tiles;
    int pat_base;
    int rows_slots;
    int ti;
    int tx;
    int ty;
    int y;
    int x;
    uint32 bp;
    uint8_t c;
    uint8_t r;
    uint8_t g;
    uint8_t b;
    uint16 cw;
    int idx_cram;
    int px;
    int py;
    uint8_t *d;
    int a;
    int cell;

    if (!dst || cols < 1 || stride_bytes < cols * 8 * 4) {
        return;
    }
    if (!emulator_initialized || !rom_loaded) {
        return;
    }
    if (!(reg[1] & 0x04) || ((system_hw & SYSTEM_PBC) != SYSTEM_MD)) {
        return;
    }

    tiles = emulator_get_pattern_atlas_tile_count();
    if (tiles < 1) {
        return;
    }

    pat_base = (reg[4] & 7) << 13;
    rows_slots = (tiles + cols - 1) / cols;
    pal_line &= 3;

    /* 整幅先铺浅灰棋盘，空槽与未用行一致 */
    for (py = 0; py < rows_slots * 8; py++) {
        d = dst + py * stride_bytes;
        for (px = 0; px < cols * 8; px++) {
            cell = ((px >> 3) ^ (py >> 3)) & 1;
            d[0] = d[1] = d[2] = (uint8_t)(cell ? 0xC0 : 0xA8);
            d[3] = 255;
            d += 4;
        }
    }

    for (ti = 0; ti < tiles; ti++) {
        ty = ti / cols;
        tx = ti % cols;
        for (y = 0; y < 8; y++) {
            a = pat_base + (ti << 5) + (y << 2);
            if (a < 0 || a + 3 >= 0x10000) {
                continue;
            }
            bp = (uint32_t)vram[a]
                | ((uint32_t)vram[a + 1] << 8)
                | ((uint32_t)vram[a + 2] << 16)
                | ((uint32_t)vram[a + 3] << 24);
            for (x = 0; x < 8; x++) {
                c = (uint8_t)(bp & 0x0Fu);
                bp >>= 4;
                px = tx * 8 + (x ^ 3);
                py = ty * 8 + y;
                d = dst + py * stride_bytes + px * 4;
                if (c == 0) {
                    cell = ((px >> 3) ^ (py >> 3)) & 1;
                    d[0] = d[1] = d[2] = (uint8_t)(cell ? 0xDC : 0xB4);
                    d[3] = 255;
                } else {
                    idx_cram = (pal_line << 4) | (c & 0x0F);
                    cw = *(uint16 *)&cram[idx_cram * 2];
                    emscripten_cram9_to_rgb888(cw, &r, &g, &b);
                    d[0] = r;
                    d[1] = g;
                    d[2] = b;
                    d[3] = 255;
                }
            }
        }
    }
}

#ifdef EMSCRIPTEN_GFX_LAYERS
#include "gfx_layers.h"

EMSCRIPTEN_KEEPALIVE
void emulator_copy_gfx_layer_rgba(int layer, uint8 *dst, int stride_bytes) {
    if (!emulator_initialized || !rom_loaded || !dst || stride_bytes < 8) {
        return;
    }
    emscripten_gfx_copy_layer_rgba(layer, dst, stride_bytes);
}
#endif

/* Save state */
EMSCRIPTEN_KEEPALIVE
int emulator_save_state(uint8_t *buffer, int *size) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }

    *size = STATE_SIZE;
    return state_save(buffer);
}

/* Load state */
EMSCRIPTEN_KEEPALIVE
int emulator_load_state(uint8_t *buffer, int size) {
    if (!emulator_initialized || !rom_loaded) {
        return -1;
    }

    return state_load(buffer);
}

/* Get state size */
EMSCRIPTEN_KEEPALIVE
int emulator_get_state_size(void) {
    return STATE_SIZE;
}

/* Reset emulator */
EMSCRIPTEN_KEEPALIVE
void emulator_reset(void) {
    if (!emulator_initialized) return;
    system_reset();
}

/* Audio callback — consume exactly one chunk of len bytes per invocation */
static void sdl_sound_callback(void *userdata, Uint8 *stream, int len) {
    if (sdl_audio.current_emulated_samples < len) {
        memset(stream, 0, len);
        return;
    }
    memcpy(stream, sdl_audio.buffer, len);
    sdl_audio.current_emulated_samples -= len;
    memmove(sdl_audio.buffer, sdl_audio.buffer + len, sdl_audio.current_emulated_samples);
    sdl_audio.current_pos = sdl_audio.buffer + sdl_audio.current_emulated_samples;
}

/* Initialize audio */
static int sdl_sound_init(void) {
    int n;
    SDL_AudioSpec as_desired;

    if(SDL_InitSubSystem(SDL_INIT_AUDIO) < 0) {
        fprintf(stderr, "SDL Audio initialization failed: %s\n", SDL_GetError());
        return 0;
    }

    as_desired.freq     = SOUND_FREQUENCY;
    as_desired.format   = AUDIO_S16SYS;
    as_desired.channels = 2;
    as_desired.samples  = SOUND_SAMPLES_SIZE;
    as_desired.callback = sdl_sound_callback;

    if(SDL_OpenAudio(&as_desired, NULL) < 0) {
        fprintf(stderr, "SDL Audio open failed: %s\n", SDL_GetError());
        return 0;
    }

    sdl_audio.current_emulated_samples = 0;
    n = SOUND_SAMPLES_SIZE * 2 * sizeof(short) * 20;
    sdl_audio.buffer = (char*)malloc(n);
    if(!sdl_audio.buffer) {
        fprintf(stderr, "Can't allocate audio buffer\n");
        return 0;
    }
    memset(sdl_audio.buffer, 0, n);
    sdl_audio.current_pos = sdl_audio.buffer;

    /* Start audio playback */
    SDL_PauseAudio(0);

    return 1;
}

/* Update audio */
static void sdl_sound_update(int enabled) {
    int size = audio_update(soundframe) * 2;

    if (enabled) {
        int i;
        short *out;

        SDL_LockAudio();
        out = (short*)sdl_audio.current_pos;
        for(i = 0; i < size; i++) {
            *out++ = soundframe[i];
        }
        sdl_audio.current_pos = (char*)out;
        sdl_audio.current_emulated_samples += size * sizeof(short);
        SDL_UnlockAudio();
    }
}

/* SDL input update - called by system */
int sdl_input_update(void) {
    /* Input is handled via emulator_set_input */
    return 0;
}

/* NTSC filter objects (required by vdp_render.c) */
#include "md_ntsc.h"
#include "sms_ntsc.h"
md_ntsc_t *md_ntsc = NULL;
sms_ntsc_t *sms_ntsc = NULL;

/* Dummy main - not used */
int main(int argc, char **argv) {
    return 0;
}
