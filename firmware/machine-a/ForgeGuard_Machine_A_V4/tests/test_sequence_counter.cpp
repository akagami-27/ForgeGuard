#include <cassert>
#include <cstdint>
#include <cstdio>
#include "sequence_counter.h"
struct FakeNvs {
  uint32_t highWater = 0; bool hasValue = false; bool failWrite = false;
  uint32_t getUInt(const char *, uint32_t d) const { return hasValue ? highWater : d; }
  size_t putUInt(const char *, uint32_t v) {
    if (failWrite) return 0;
    highWater = v;
    hasValue = true;
    return sizeof(uint32_t);
  }
};
int main() {
  constexpr uint32_t floor = 554, block = 256;
  uint32_t current = 0, reserved = 0;
  FakeNvs nvs;
  assert(forgeguard::reserveSequenceBlock(nvs, floor, block, current, reserved));
  assert(current == 554 && reserved == 810 && nvs.highWater == 810);
  ++current; assert(current == 555);
  assert(forgeguard::reserveSequenceBlock(nvs, floor, block, current, reserved));
  assert(current == 810 && reserved == 1066);
  ++current; assert(current == 811);
  assert(forgeguard::reserveSequenceBlock(nvs, 1200, block, current, reserved));
  assert(current == 1200 && reserved == 1456);
  nvs.failWrite = true;
  const uint32_t oldCurrent = current, oldReserved = reserved;
  assert(!forgeguard::reserveSequenceBlock(nvs, 1200, block, current, reserved));
  assert(current == oldCurrent && reserved == oldReserved);
  nvs.failWrite = false;
  assert(!forgeguard::reserveSequenceBlock(nvs, 1200, 0, current, reserved));
  nvs.highWater = UINT32_MAX - 10;
  assert(!forgeguard::reserveSequenceBlock(nvs, 1200, block, current, reserved));
  std::puts("sequence_counter: all tests passed");
}
