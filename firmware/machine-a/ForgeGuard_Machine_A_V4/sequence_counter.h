#pragma once
#include <stdint.h>
#include <stddef.h>
namespace forgeguard {
template <typename Storage>
bool reserveSequenceBlock(Storage &storage, uint32_t initialFloor,
                          uint32_t blockSize, uint32_t &currentSequence,
                          uint32_t &reservedThrough) {
  if (blockSize == 0) return false;
  uint32_t persistedHighWater = storage.getUInt("seq_hi", initialFloor);
  if (persistedHighWater < initialFloor) persistedHighWater = initialFloor;
  if (persistedHighWater > UINT32_MAX - blockSize) return false;
  const uint32_t newHighWater = persistedHighWater + blockSize;
  if (storage.putUInt("seq_hi", newHighWater) != sizeof(uint32_t)) return false;
  currentSequence = persistedHighWater;
  reservedThrough = newHighWater;
  return true;
}
}  // namespace forgeguard
