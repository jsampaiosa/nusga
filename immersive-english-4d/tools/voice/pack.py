# Builds the app's audio/ folder from the clips record.py made.
#   python pack.py texts.json clips/ ../../audio kitchen [bathroom ...]
# audio/<room>-<n>.json = {"a": [base64 MP3, ...]} (80 clips each), audio/common-<n>.json (texts said in
# two or more places, and the app's own lines), and
# audio/index.json = {"packs": [names], "rooms": {room: [names]}, "t": {text: [pack, i]}, "b": {...}}.
# t = voice A for each text, b = voice B (second voice) where it exists. Texts are keyed with runs of
# white space made one space, as js/speech.js looks them up.
import json, sys, os, base64, hashlib
from record import clip_name, VOICE_A, VOICE_B
src, clips, out, rooms = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
d = json.load(open(src)); key = lambda t: ' '.join(t.split())
os.makedirs(out, exist_ok=True)
for f in os.listdir(out):  # start clean, so no pack from an earlier build is left behind
    if f.endswith('.json'): os.remove(os.path.join(out, f))
ix = {'voice': [VOICE_A, VOICE_B], 'packs': [], 'rooms': {}, 't': {}, 'b': {}}
def build(group, items):
    names = []
    for c in range(0, len(items), 80):
        name = f'{group}-{c // 80 + 1}' if len(items) > 80 else group
        pi = len(ix['packs']); ix['packs'].append(name); names.append(name)
        a = []
        for voice, text in items[c:c + 80]:
            a.append(base64.b64encode(open(os.path.join(clips, clip_name(voice, text)), 'rb').read()).decode())
            ix['t' if voice == VOICE_A else 'b'][key(text)] = [pi, len(a) - 1]
        json.dump({'a': a}, open(os.path.join(out, name + '.json'), 'w'), separators=(',', ':'))
    return names
# a text said in two or more places goes in the shared packs, loaded with any recorded place
rooms_of = {}
for r in rooms:
    for voice, ts in ((VOICE_A, d['rooms'][r]), (VOICE_B, d.get('b', {}).get(r, []))):
        for t in ts: rooms_of.setdefault((voice, key(t)), set()).add(r)
seen = set()
def take(voice, ts, shared):
    r = []
    for t in ts:
        k = (voice, key(t))
        if k in seen or (len(rooms_of.get(k, ())) > 1) != shared: continue
        seen.add(k); r.append((voice, t))
    return r
common = take(VOICE_A, d['common'], False) + [x for r in rooms for x in take(VOICE_A, d['rooms'][r], True) + take(VOICE_B, d.get('b', {}).get(r, []), True)]
ix['rooms']['common'] = build('common', common)
for r in rooms:
    ix['rooms'][r] = build(r, take(VOICE_A, d['rooms'][r], False) + take(VOICE_B, d.get('b', {}).get(r, []), False))
json.dump(ix, open(os.path.join(out, 'index.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(ix['t']), 'texts,', len(ix['b']), 'second-voice texts,', len(ix['packs']), 'packs')
