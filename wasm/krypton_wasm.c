/*
 * krypton_wasm.c - the only place where libkrypton's krypton.h meets the
 * JavaScript boundary.
 *
 * Every exported function is called from the AudioWorklet thread only.
 * The panel snapshot is written into a static buffer so the JS side never
 * allocates or frees wasm memory for it.
 */

#include <emscripten/emscripten.h>
#include <stdint.h>

#include <krypton.h>

#define WASM_EXPORT EMSCRIPTEN_KEEPALIVE

/*
 * The panel snapshot, int32[13]:
 *
 *   0  selected rhythm group (0..15), or -1 when there is no view
 *   1  selected A/B/C bank (1, 2 or 4; 0 is unlatched), or -1 when no view
 *   2  non-zero while the transport runs
 *   3  the KRYPTON_LAMP_* bitmask
 *   4  the length of the pattern in sixteenth steps
 *   5  beats per measure (3, 4 or 5)
 *   6  non-zero when the group has an intro
 *   7  non-zero when the group has a fill-in
 *   8  the play phase (KRYPTON_PLAY_*)
 *   9  the current playhead step, zero-based
 *  10  the length of the playing figure in steps
 *  11  the asserted rhythm buttons, bit n = group n
 *  12  the asserted A/B/C buttons, a KRYPTON_VARIATION_* bitmask
 */
static int32_t panel_out[13];

WASM_EXPORT uint32_t kr_version(void)
{
    return KRYPTON_VERSION_NUMBER;
}

WASM_EXPORT int32_t kr_group_count(void)
{
    return KRYPTON_RHYTHM_GROUP_COUNT;
}

WASM_EXPORT int32_t kr_variation_count(void)
{
    return KRYPTON_VARIATION_COUNT;
}

WASM_EXPORT int32_t kr_instrument_count(void)
{
    return KRYPTON_INSTR_COUNT;
}

WASM_EXPORT int32_t kr_volume_group_count(void)
{
    return KRYPTON_VOLUME_GROUP_COUNT;
}

WASM_EXPORT void *kr_create(uint32_t sample_rate)
{
    return krypton_create_context(sample_rate);
}

WASM_EXPORT void kr_destroy(void *ctx)
{
    krypton_destroy_context(ctx);
}

WASM_EXPORT void kr_reset(void *ctx)
{
    krypton_reset(ctx);
}

WASM_EXPORT void kr_process(void *ctx, int16_t *stereo_out, int32_t frames)
{
    krypton_process(ctx, stereo_out, (size_t)frames);
}

WASM_EXPORT void kr_trigger(void *ctx, int32_t instrument)
{
    krypton_trigger(ctx, (krypton_instr)instrument, 127u);
}

WASM_EXPORT void kr_select_group(void *ctx, int32_t group, int32_t variation)
{
    krypton_select_rhythm(
        ctx, KRYPTON_RHYTHM((krypton_rhythm_group)group,
                            (krypton_variation)variation));
}

/* The combination behaviour of the panel: bit n is the key of group n, with
 * the upper row and the rightmost key taking priority. The special beat keys
 * (WALTZ, BALLAD, 5/4) and the Swing key are handled by the library from the
 * same mask. */
WASM_EXPORT void kr_select_rhythms(void *ctx, int32_t group_buttons,
                                   int32_t variation)
{
    krypton_select_rhythms(ctx, (uint32_t)group_buttons,
                           (krypton_variation)variation);
}

WASM_EXPORT void kr_set_variation(void *ctx, int32_t variation)
{
    krypton_set_variation(ctx, (krypton_variation)variation);
}

WASM_EXPORT void kr_start(void *ctx)
{
    krypton_start(ctx);
}

WASM_EXPORT void kr_stop(void *ctx)
{
    krypton_stop(ctx);
}

WASM_EXPORT void kr_intro_fill(void *ctx)
{
    krypton_intro_fill(ctx);
}

WASM_EXPORT int32_t kr_running(void *ctx)
{
    return krypton_running(ctx) ? 1 : 0;
}

WASM_EXPORT void kr_set_tempo(void *ctx, int32_t bpm)
{
    krypton_set_tempo(ctx, (uint16_t)bpm, 0u);
}

/* A zero tempo is the library's external-clock sentinel. */
WASM_EXPORT void kr_clock_tick(void *ctx)
{
    krypton_clock_tick(ctx);
}

WASM_EXPORT void kr_set_swing(void *ctx, int32_t swing_q16)
{
    krypton_set_swing(ctx, swing_q16);
}

WASM_EXPORT void kr_set_swing_mode(void *ctx, int32_t mode)
{
    krypton_set_swing_mode(ctx, (krypton_swing_mode)mode);
}

WASM_EXPORT void kr_set_master_volume(void *ctx, int32_t volume_q16)
{
    krypton_set_master_volume(ctx, volume_q16);
}

WASM_EXPORT void kr_set_group_volume(void *ctx, int32_t group, int32_t volume_q16)
{
    krypton_set_group_volume(ctx, (krypton_volume_group)group, volume_q16);
}

WASM_EXPORT void kr_set_group_pan(void *ctx, int32_t group, int32_t pan_q16)
{
    krypton_set_group_pan(ctx, (krypton_volume_group)group, pan_q16);
}

WASM_EXPORT void kr_set_group_reverb_send(void *ctx, int32_t group,
                                          int32_t send_q16)
{
    krypton_set_group_reverb_send(ctx, (krypton_volume_group)group, send_q16);
}

WASM_EXPORT void kr_set_instr_pan(void *ctx, int32_t instrument, int32_t pan_q16)
{
    krypton_set_instr_pan(ctx, (krypton_instr)instrument, pan_q16);
}

WASM_EXPORT int32_t kr_panel_state(void *ctx)
{
    struct krypton_pattern_view view;

    if (krypton_get_pattern_view((const krypton_context)ctx, &view)) {
        panel_out[0] = (int32_t)view.group;
        panel_out[1] = (int32_t)view.variation;
        panel_out[2] = view.running ? 1 : 0;
        panel_out[3] = (int32_t)view.lamps;
        panel_out[4] = (int32_t)view.step_count;
        panel_out[5] = (int32_t)view.beats_per_measure;
        panel_out[6] = view.intro_available ? 1 : 0;
        panel_out[7] = view.fill_available ? 1 : 0;
        panel_out[8] = (int32_t)view.phase;
        panel_out[9] = (int32_t)view.step;
        panel_out[10] = (int32_t)view.step_length;
        panel_out[11] = (int32_t)view.group_buttons;
        panel_out[12] = (int32_t)view.variation_buttons;
    } else {
        for (int i = 0; i < 13; i += 1) {
            panel_out[i] = 0;
        }
        panel_out[0] = -1;
        panel_out[1] = -1;
    }

    return (int32_t)(uintptr_t)panel_out;
}
