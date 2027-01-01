#ifndef LZMA_DECODE_H
#define LZMA_DECODE_H

#include <stddef.h>
#include <stdint.h>

/*
 * Minimal LZMA1 stream decoder.
 *
 * Input format (standard .lzma header):
 *   Byte  0:      properties byte  (lc + lp*9 + pb*45)
 *   Bytes 1-4:    dictionary size  (LE uint32)
 *   Bytes 5-12:   uncompressed size (LE uint64, 0xFFFFFFFFFFFFFFFF = unknown)
 *   Bytes 13+:    range-coded data
 *
 * Returns 0 on success, negative on error.
 * *out_len is set to the number of bytes actually written.
 */
int lzma_decode(const uint8_t *src, size_t src_len,
                uint8_t *dst, size_t dst_cap, size_t *out_len);

#define LZMA_HEADER_SIZE 13

/* Read the uncompressed size from a .lzma header (bytes 5..12). */
static inline uint64_t lzma_header_uncompressed_size(const uint8_t *hdr) {
    uint64_t size = 0;
    for (int i = 0; i < 8; i++)
        size |= (uint64_t)hdr[5 + i] << (i * 8);
    return size;
}

#endif /* LZMA_DECODE_H */
