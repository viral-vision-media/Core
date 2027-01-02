#!/usr/bin/env python3
"""Generate Core's native alarm tone: a harsh two-tone buzzer that loops seamlessly.

Peak-normalised to -0.3 dBFS with a high RMS (square-ish harmonics), so it is the loudest
waveform the speaker can play without digital clipping. 2-second loop, 44.1 kHz, 16-bit mono.
"""
import math
import struct
import sys
import wave

RATE = 44100
DUR = 2.0
N = int(RATE * DUR)
samples = []
for i in range(N):
    t = i / RATE
    # Alternate between two tones every 125 ms (8 Hz buzz) — the classic alarm-clock pattern.
    hi = (int(t * 8) % 2) == 0
    f = 2350.0 if hi else 1860.0
    # Add odd harmonics with 1/n decay → a square-like, piercing but not painful tone.
    v = math.sin(2 * math.pi * f * t)
    v += 0.5 * math.sin(2 * math.pi * 3 * f * t)
    v += 0.25 * math.sin(2 * math.pi * 5 * f * t)
    # A 16 Hz tremolo makes it "beep-beep" instead of a steady drone.
    v *= 0.65 + 0.35 * (1.0 if (int(t * 16) % 2) == 0 else 0.0)
    samples.append(v)

peak = max(abs(s) for s in samples) or 1.0
gain = (10 ** (-0.3 / 20)) / peak
# Short fades at the loop ends keep the loop point click-free.
fade = int(RATE * 0.004)
out = bytearray()
for i, s in enumerate(samples):
    v = s * gain
    if i < fade:
        v *= i / fade
    elif i > N - fade:
        v *= (N - i) / fade
    out += struct.pack('<h', int(max(-1.0, min(1.0, v)) * 32767))

path = sys.argv[1]
with wave.open(path, 'wb') as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(RATE)
    w.writeframes(bytes(out))
print(f'wrote {path}: {N} samples, peak gain {gain:.3f}')
