# Records the texts listed by extract.cjs with Kokoro (open-source neural TTS, Apache-2.0).
#   python record.py texts.json clips/ kitchen [bathroom ...]
# Voice A (af_heart, American female) says every text; voice B (am_michael, American male) also says
# the texts in "b". Speed 0.95, a little slower than normal. Each clip is a 24 kHz mono MP3 at 40 kb/s
# named by a hash of voice + text, so a second run records only texts that are new or changed.
# fixes.json: words the voice says wrong. "texts": a whole text -> the same text with Kokoro phoneme
# markup, e.g. "[read](/ɹˈid/) a book"; "words": a word -> its phonemes, used in every text.
import json, sys, os, hashlib

VOICE_A, VOICE_B, SPEED = 'af_heart', 'am_michael', 0.95

def clip_name(voice, text):
    key = text if voice == VOICE_A else f'{voice}|{text}'
    return hashlib.sha1(key.encode()).hexdigest()[:16] + '.mp3'

def spoken(text, fixes):
    import re
    if text in fixes.get('texts', {}): return fixes['texts'][text]
    for w, ph in fixes.get('words', {}).items():
        text = re.sub(rf'(?i)\b{re.escape(w)}\b', lambda m: f'[{m.group(0)}](/{ph}/)', text)
    return text

def main():
    import subprocess, numpy as np, soundfile as sf
    from kokoro import KPipeline
    src, outdir, rooms = sys.argv[1], sys.argv[2], sys.argv[3:]
    here = os.path.dirname(os.path.abspath(__file__))
    fx = os.path.join(here, 'fixes.json')
    fixes = json.load(open(fx)) if os.path.exists(fx) else {}
    d = json.load(open(src))
    jobs = [(VOICE_A, t) for t in d['common']]
    for r in rooms:
        jobs += [(VOICE_A, t) for t in d['rooms'].get(r, [])] + [(VOICE_B, t) for t in d.get('b', {}).get(r, [])]
    os.makedirs(outdir, exist_ok=True)
    pipe = KPipeline(lang_code='a', repo_id='hexgrad/Kokoro-82M')
    todo = [(v, t) for v, t in jobs if not os.path.exists(os.path.join(outdir, clip_name(v, t)))]
    print(f'{len(jobs)} clips, {len(todo)} to record', flush=True)
    for i, (voice, text) in enumerate(todo):
        mp3 = os.path.join(outdir, clip_name(voice, text)); wav = mp3[:-4] + '.wav'
        audio = [r.audio.numpy() for r in pipe(spoken(text, fixes), voice=voice, speed=SPEED) if r.audio is not None]
        sf.write(wav, np.concatenate(audio), 24000)
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', wav, '-ac', '1', '-ar', '24000', '-b:a', '40k', mp3], check=True)
        os.remove(wav)
        if i % 100 == 99: print(i + 1, len(todo), flush=True)
    print('done')


if __name__ == '__main__':
    main()
