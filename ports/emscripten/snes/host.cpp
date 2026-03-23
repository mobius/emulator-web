/**
 * Snes9x — Emscripten 宿主层（非 libretro 前端）
 * 通过 stub environment + 回调驱动已有 libretro.cpp 中的核心逻辑。
 */

#include <SDL.h>
#include <emscripten.h>

#include <cstring>
#include <cstdlib>
#include <cstdio>
#include <vector>

#include "libretro.h"
#include "snes9x.h"
#include "memmap.h"
#include "gfx.h"
#include "ppu.h"

#define SOUND_FREQUENCY 32040
#define SOUND_SAMPLES_SIZE 2048
#define MAX_FB_W 512
#define MAX_FB_H 478

static int g_emulator_ok = 0;
static int g_rom_loaded = 0;
static uint16_t g_pad0 = 0;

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

static void audio_batch_enqueue(const int16_t *data, size_t frames)
{
    const int bytes = (int)(frames * 2 * sizeof(int16_t));
    if (bytes <= 0 || !data) {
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

EMSCRIPTEN_KEEPALIVE
int emulator_load_state(const uint8_t *src, int src_size)
{
    if (!src || src_size <= 0 || !g_rom_loaded) {
        return -1;
    }
    return retro_unserialize(src, (size_t)src_size) ? 0 : -1;
}

/* 调试用：PPU / IPPU 摘要（文本由前端展示） */
EMSCRIPTEN_KEEPALIVE
int emulator_fill_debug_text(char *buf, int buf_size)
{
    if (!buf || buf_size < 32 || !g_rom_loaded) {
        return -1;
    }

    snprintf(buf, (size_t)buf_size,
             "PPU: BGMode=%u Bright=%u ScreenHeight=%u\n"
             "VMA.Addr=$%04X Mosaic=%u\n"
             "Blit %dx%d  Rendered %dx%d\n"
             "FrameCount=%u",
             (unsigned)PPU.BGMode, (unsigned)PPU.Brightness, (unsigned)PPU.ScreenHeight,
             (unsigned)PPU.VMA.Address, (unsigned)PPU.Mosaic,
             g_fb_w, g_fb_h,
             (int)IPPU.RenderedScreenWidth, (int)IPPU.RenderedScreenHeight,
             (unsigned)IPPU.FrameCount);
    return 0;
}

}

int main(int, char **)
{
    return 0;
}
