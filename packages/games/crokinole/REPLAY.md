# Crokinole replay and rendering

Version 1.2.0 changes where shots settle. Keep finished tables on their original bundle.
The host accepts only the flick parameters, supplies the seeded wobble and settles the board.
The client shows at most one disc diameter before acknowledgement, then trims that time from
the authoritative tracks. Skip replay discards the presentation queue and shows the latest frame.

The existing shot and pre-shot table remain the replay source. A viewer without the solver
can consume `encode(slideOf(view)!.film)` from a producer with the version's rules. No film is
added to a stored event, state hash or ordinary room message.

## Binary format

Version 1 uses big-endian words. A version byte and a 16-bit duration in 960 Hz ticks precede
one frame per 32 ticks, rounding the count up. A frame starts with a count, then six bytes per
moving disc. The index byte addresses the pre-shot discs followed by the shooter. Two 16-bit
coordinates use a bias of 32768 in thousandths of an inch. The final byte counts 256ths of a
turn. Hold omitted discs at their last position. The final frame ends at the stated duration.

Each remaining eight bytes give an impact's 16-bit tick, kind byte (disc, peg, rail, hole20
in order), impulse byte in units of 512 thousandths of an inch per second, and the same two
coordinates. This quantisation is for playback only.

## Optional 3D

Keep the maple veneer, brass caps and contact lighting on the shared painting for Compatibility.
A future View3D experiment needs a compatible Pixi version, registration before application
initialisation and a successful shader test under the frame CSP. Select the renderer before
loading its chunk. Reuse the same disc tracks, view rotation and DOM mirror. Measure initial
JS, low-tier frame times and device memory before enabling PBR. No 3D runtime ships here.
