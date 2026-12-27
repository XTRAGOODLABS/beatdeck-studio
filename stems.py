# Beatdeck stem splitter. Runs on the Python that Spin Deck's stem maker installed (Demucs, MIT licence).
# Usage: stems.py input.wav output_folder     Prints: P <0-1>, STATUS <text>, DONE, ERROR <text>
import os, sys, types, wave


def say(*a):
    print(*a, flush=True)


def main():
    src, out = sys.argv[1], sys.argv[2]
    try:
        os.nice(5)  # Beatdeck's sound comes first
    except Exception:
        pass
    say("STATUS loading")
    import numpy as np
    import torch
    import demucs.apply as ap
    from demucs.audio import convert_audio
    from demucs.pretrained import get_model

    torch.set_num_threads(max(2, (os.cpu_count() or 4) // 2))
    with wave.open(src, "rb") as w:
        rate, ch, n = w.getframerate(), w.getnchannels(), w.getnframes()
        if w.getsampwidth() != 2:
            raise RuntimeError("unexpected sample format")
        pcm = np.frombuffer(w.readframes(n), dtype="<i2").reshape(-1, ch).T
    mix = torch.from_numpy(pcm.astype("float32") / 32768.0)
    model = get_model("htdemucs")
    model.eval()
    mix = convert_audio(mix, rate, model.samplerate, model.audio_channels)

    def progress(items, **_):
        items = list(items)
        for i, item in enumerate(items):
            say("P %.4f" % (i / len(items)))
            yield item

    ap.tqdm = types.SimpleNamespace(tqdm=progress)
    say("STATUS splitting")
    ref = mix.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    # The Mac's graphics chip can't run this model, so it uses the main processor.
    with torch.no_grad():
        parts = ap.apply_model(model, ((mix - mean) / std)[None], device="cpu", shifts=0, split=True, overlap=0.25, progress=True)[0]
    parts = parts * std + mean
    scale = min(1.0, 0.999 / max(float(parts.abs().max()), 1e-9))  # one level for all four, so the balance stays right
    say("P 0.99")
    for name, part in zip(model.sources, parts):
        data = (part * scale * 32767).round().clamp(-32768, 32767).short().T.contiguous().numpy()
        with wave.open(os.path.join(out, name + ".wav"), "wb") as w:
            w.setnchannels(data.shape[1])
            w.setsampwidth(2)
            w.setframerate(model.samplerate)
            w.writeframes(data.astype("<i2").tobytes())
    say("SCALE %.6f" % scale)
    say("DONE")


try:
    main()
except Exception as e:
    say("ERROR " + (type(e).__name__ + ": " + str(e)).replace("\n", " ")[:300])
    sys.exit(1)
