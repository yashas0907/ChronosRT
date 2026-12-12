#include "chronos.h"

/*
 * Convert a cycle-counter delta to nanoseconds without overflow.
 * cycles_per_sec comes from SYSPAGE_ENTRY(qtime)->cycles_per_sec on QNX.
 * Split into whole seconds + remainder so (rem * 1e9) stays < 2^64 for any
 * counter frequency below ~18 GHz; use 128-bit math when the compiler has it.
 */
uint64_t chronos_cycles_to_ns(uint64_t cycles, uint64_t cycles_per_sec)
{
    if (cycles_per_sec == 0) {
        return 0;
    }
#if defined(__SIZEOF_INT128__)
    unsigned __int128 wide = (unsigned __int128)cycles * 1000000000u;
    return (uint64_t)(wide / cycles_per_sec);
#else
    uint64_t sec = cycles / cycles_per_sec;
    uint64_t rem = cycles % cycles_per_sec;
    return sec * 1000000000ull + (rem * 1000000000ull) / cycles_per_sec;
#endif
}
