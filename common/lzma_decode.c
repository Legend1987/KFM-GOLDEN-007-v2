/*
 * Minimal LZMA1 decoder — public domain.
 *
 * Based on the LZMA specification (7-zip SDK) by Igor Pavlov.
 * This is a single-call, memory-to-memory decoder for the .lzma
 * container format (5-byte props + 8-byte size + compressed data).
 *
 * Constraints:
 *   - Uncompressed size must be known (stored in the header).
 *   - Allocates dictionary on the stack/caller buffer, not internally.
 *   - No threads, no I/O, no malloc.  Pure computation.
 */

#include "lzma_decode.h"
#include <string.h>

/* ── Range decoder ─────────────────────────────────────────────── */

typedef struct {
    const uint8_t *buf;
    size_t         pos;
    size_t         end;
    uint32_t       code;
    uint32_t       range;
} RangeDec;

static void rc_init(RangeDec *rc, const uint8_t *src, size_t len) {
    rc->buf   = src;
    rc->pos   = 0;
    rc->end   = len;
    rc->code  = 0;
    rc->range = 0xFFFFFFFF;
    for (int i = 0; i < 5; i++) {
        rc->code = (rc->code << 8) | (rc->pos < rc->end ? rc->buf[rc->pos++] : 0);
    }
}

static void rc_normalize(RangeDec *rc) {
    if (rc->range < (1u << 24)) {
        rc->range <<= 8;
        rc->code = (rc->code << 8) | (rc->pos < rc->end ? rc->buf[rc->pos++] : 0);
    }
}

static int rc_bit(RangeDec *rc, uint16_t *prob) {
    rc_normalize(rc);
    uint32_t bound = (rc->range >> 11) * (*prob);
    if (rc->code < bound) {
        rc->range = bound;
        *prob += (uint16_t)((2048 - *prob) >> 5);
        return 0;
    } else {
        rc->range -= bound;
        rc->code  -= bound;
        *prob -= (uint16_t)(*prob >> 5);
        return 1;
    }
}

static int rc_direct(RangeDec *rc, int bits) {
    uint32_t result = 0;
    for (int i = 0; i < bits; i++) {
        rc_normalize(rc);
        rc->range >>= 1;
        rc->code -= rc->range;
        uint32_t t = 0 - ((uint32_t)rc->code >> 31);
        rc->code += rc->range & t;
        result = (result << 1) | (t + 1);
    }
    return (int)result;
}

static int rc_tree(RangeDec *rc, uint16_t *probs, int bits) {
    uint32_t m = 1;
    for (int i = 0; i < bits; i++)
        m = (m << 1) | (uint32_t)rc_bit(rc, &probs[m]);
    return (int)(m - ((uint32_t)1 << bits));
}

static int rc_tree_reverse(RangeDec *rc, uint16_t *probs, int bits) {
    uint32_t m = 1;
    int symbol = 0;
    for (int i = 0; i < bits; i++) {
        int b = rc_bit(rc, &probs[m]);
        m = (m << 1) | (uint32_t)b;
        symbol |= b << i;
    }
    return symbol;
}

/* ── LZMA state machine ───────────────────────────────────────── */

#define STATES     12
#define POS_SLOTS  64
#define LIT_CTX    (1 << 12)  /* max: lc=4, lp=4 → 1<<(4+4+8)=too big; we allocate dynamically below */
#define ALIGN_BITS 4
#define END_MARKER 0xFFFFFFFF

#define kNumLenToPosStates  4
#define kMatchMinLen        2
#define kNumAlignBits       4

static int state_update_lit(int s)   { return s < 4 ? 0 : s < 10 ? s - 3 : s - 6; }
static int state_update_match(int s) { return s < 7 ? 7 : 10; }
static int state_update_rep(int s)   { return s < 7 ? 8 : 11; }
static int state_update_short(int s) { return s < 7 ? 9 : 11; }

#define PROB_INIT 1024

static void probs_init(uint16_t *p, size_t n) {
    for (size_t i = 0; i < n; i++) p[i] = PROB_INIT;
}

int lzma_decode(const uint8_t *src, size_t src_len,
                uint8_t *dst, size_t dst_cap, size_t *out_len) {
    if (src_len < LZMA_HEADER_SIZE) return -1;

    /* Parse header */
    uint8_t props_byte = src[0];
    if (props_byte >= (9 * 5 * 5)) return -2;

    int lc = props_byte % 9;
    int tmp = props_byte / 9;
    int lp = tmp % 5;
    int pb = tmp / 5;

    uint32_t dict_size = 0;
    for (int i = 0; i < 4; i++)
        dict_size |= (uint32_t)src[1 + i] << (i * 8);
    if (dict_size < (1u << 12)) dict_size = (1u << 12);

    uint64_t uncompressed_size = lzma_header_uncompressed_size(src);
    if (uncompressed_size == 0xFFFFFFFFFFFFFFFFULL) return -3;
    if ((size_t)uncompressed_size > dst_cap) return -4;

    size_t target = (size_t)uncompressed_size;
    const uint8_t *compressed = src + LZMA_HEADER_SIZE;
    size_t comp_len = src_len - LZMA_HEADER_SIZE;

    /* Probability tables — allocated as a single block on the stack.
     * Total: ~30 KB for typical lc=3,lp=0,pb=2 settings. */
    int lit_count = 1 << (lc + lp);
    /* Each literal sub-coder uses 0x300 probs */
    int lit_total = lit_count * 0x300;

    /* For large lc+lp the stack allocation may be too big; reject. */
    if (lc + lp > 8) return -5;

    uint16_t lit_probs[256 * 0x300];  /* max 256 * 768 = 196608 entries = ~384 KB */
    uint16_t is_match[STATES << 4];
    uint16_t is_rep[STATES];
    uint16_t is_rep_g0[STATES];
    uint16_t is_rep_g1[STATES];
    uint16_t is_rep_g2[STATES];
    uint16_t is_rep0_long[STATES << 4];
    uint16_t pos_slot[kNumLenToPosStates][POS_SLOTS];
    uint16_t spec_pos[114];
    uint16_t align_probs[1 << kNumAlignBits];

    /* Length decoders */
    uint16_t len_choice[2];
    uint16_t len_low[1 << 7];      /* (1 << pb) * 8 — we use pb <= 4 → 16*8=128 */
    uint16_t len_mid[1 << 7];
    uint16_t len_high[256];

    uint16_t rep_len_choice[2];
    uint16_t rep_len_low[1 << 7];
    uint16_t rep_len_mid[1 << 7];
    uint16_t rep_len_high[256];

    probs_init(lit_probs, (size_t)lit_total);
    probs_init(is_match, sizeof(is_match)/sizeof(is_match[0]));
    probs_init(is_rep, STATES);
    probs_init(is_rep_g0, STATES);
    probs_init(is_rep_g1, STATES);
    probs_init(is_rep_g2, STATES);
    probs_init(is_rep0_long, sizeof(is_rep0_long)/sizeof(is_rep0_long[0]));
    probs_init((uint16_t *)pos_slot, kNumLenToPosStates * POS_SLOTS);
    probs_init(spec_pos, 114);
    probs_init(align_probs, 1 << kNumAlignBits);
    probs_init(len_choice, 2);
    probs_init(len_low, sizeof(len_low)/sizeof(len_low[0]));
    probs_init(len_mid, sizeof(len_mid)/sizeof(len_mid[0]));
    probs_init(len_high, 256);
    probs_init(rep_len_choice, 2);
    probs_init(rep_len_low, sizeof(rep_len_low)/sizeof(rep_len_low[0]));
    probs_init(rep_len_mid, sizeof(rep_len_mid)/sizeof(rep_len_mid[0]));
    probs_init(rep_len_high, 256);

    RangeDec rc;
    rc_init(&rc, compressed, comp_len);

    int state = 0;
    uint32_t rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0;
    size_t pos = 0;

    while (pos < target) {
        int pos_state = (int)(pos & ((1u << pb) - 1));

        if (!rc_bit(&rc, &is_match[(state << 4) + pos_state])) {
            /* Literal */
            uint16_t *lit;
            int lit_state = (int)((pos & ((1u << lp) - 1)) << lc);
            if (pos > 0)
                lit_state += (int)((dst[pos - 1] >> (8 - lc)) & ((1 << lc) - 1));
            lit = &lit_probs[lit_state * 0x300];

            uint32_t symbol;
            if (state >= 7 && pos > 0) {
                /* Decode literal after match — uses match byte */
                uint8_t match_byte = dst[pos - rep0 - 1];
                symbol = 1;
                int off = 0x100;
                do {
                    int match_bit = (match_byte >> 7) & 1;
                    match_byte <<= 1;
                    int idx = off + (match_bit << 8) + (int)symbol;
                    int b = rc_bit(&rc, &lit[idx]);
                    symbol = (symbol << 1) | (uint32_t)b;
                    if (match_bit != b) {
                        off = 0;
                    }
                } while (symbol < 0x100);
            } else {
                symbol = 1;
                while (symbol < 0x100)
                    symbol = (symbol << 1) | (uint32_t)rc_bit(&rc, &lit[symbol]);
            }
            dst[pos++] = (uint8_t)(symbol & 0xFF);
            state = state_update_lit(state);
            continue;
        }

        /* Match or rep */
        uint32_t len;

        if (rc_bit(&rc, &is_rep[state])) {
            /* RepMatch */
            if (!rc_bit(&rc, &is_rep_g0[state])) {
                if (!rc_bit(&rc, &is_rep0_long[(state << 4) + pos_state])) {
                    /* ShortRep */
                    if (pos == 0) return -6;
                    dst[pos] = dst[pos - rep0 - 1];
                    pos++;
                    state = state_update_short(state);
                    continue;
                }
                /* rep0 stays */
            } else {
                uint32_t dist;
                if (!rc_bit(&rc, &is_rep_g1[state])) {
                    dist = rep1;
                } else {
                    if (!rc_bit(&rc, &is_rep_g2[state])) {
                        dist = rep2;
                    } else {
                        dist = rep3;
                        rep3 = rep2;
                    }
                    rep2 = rep1;
                }
                rep1 = rep0;
                rep0 = dist;
            }

            /* Decode rep length */
            if (!rc_bit(&rc, &rep_len_choice[0])) {
                int ps = pos_state << 3;
                len = (uint32_t)rc_tree(&rc, &rep_len_low[ps], 3);
            } else if (!rc_bit(&rc, &rep_len_choice[1])) {
                int ps = pos_state << 3;
                len = 8 + (uint32_t)rc_tree(&rc, &rep_len_mid[ps], 3);
            } else {
                len = 16 + (uint32_t)rc_tree(&rc, rep_len_high, 8);
            }
            len += kMatchMinLen;
            state = state_update_rep(state);
        } else {
            /* Match */
            rep3 = rep2; rep2 = rep1; rep1 = rep0;

            /* Decode match length */
            if (!rc_bit(&rc, &len_choice[0])) {
                int ps = pos_state << 3;
                len = (uint32_t)rc_tree(&rc, &len_low[ps], 3);
            } else if (!rc_bit(&rc, &len_choice[1])) {
                int ps = pos_state << 3;
                len = 8 + (uint32_t)rc_tree(&rc, &len_mid[ps], 3);
            } else {
                len = 16 + (uint32_t)rc_tree(&rc, len_high, 8);
            }
            len += kMatchMinLen;

            /* Decode match distance */
            int len_state = (int)(len - kMatchMinLen);
            if (len_state >= kNumLenToPosStates)
                len_state = kNumLenToPosStates - 1;

            int slot = rc_tree(&rc, pos_slot[len_state], 6);
            if (slot >= 4) {
                int direct_bits = (slot >> 1) - 1;
                uint32_t dist = (2 | ((uint32_t)slot & 1)) << direct_bits;

                if (slot < 14) {
                    /* Use spec_pos probability tree */
                    int base = (int)dist - slot;
                    dist += (uint32_t)rc_tree_reverse(&rc, &spec_pos[base], direct_bits);
                } else {
                    dist += (uint32_t)rc_direct(&rc, direct_bits - kNumAlignBits) << kNumAlignBits;
                    dist += (uint32_t)rc_tree_reverse(&rc, align_probs, kNumAlignBits);
                }
                rep0 = dist;
            } else {
                rep0 = (uint32_t)slot;
            }

            if (rep0 == 0xFFFFFFFF) {
                /* End-of-stream marker */
                break;
            }
            state = state_update_match(state);
        }

        /* Copy match bytes */
        if (rep0 + 1 > (uint32_t)pos) return -7;
        if (pos + len > target) len = (uint32_t)(target - pos);
        for (uint32_t i = 0; i < len; i++) {
            dst[pos] = dst[pos - rep0 - 1];
            pos++;
        }
    }

    *out_len = pos;
    return 0;
}
