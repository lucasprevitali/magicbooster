"""Divide il file scaricato da Impostazioni -> "Genera dati bustine per il sito"
in data/boosters/<set>.json (uno per espansione) + data/boosters/index.json (prezzi di tutti i set).

Uso (dalla cartella del sito):
    python tools/dati-bustine.py magicbooster-bustine-AAAA-MM-GG.json
"""
import json, os, sys

src = sys.argv[1] if len(sys.argv) > 1 else None
if not src:
    sys.exit('Indica il file: python tools/dati-bustine.py magicbooster-bustine-AAAA-MM-GG.json')
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'boosters')
os.makedirs(root, exist_ok=True)
data = json.load(open(src, encoding='utf-8'))
index = {'generated': data['generated'], 'sets': {}}
for old in os.listdir(root):
    if old.endswith('.json'):
        os.remove(os.path.join(root, old))
for code, info in data['sets'].items():
    with open(os.path.join(root, f'{code}.json'), 'w', encoding='utf-8') as f:
        json.dump(info, f, separators=(',', ':'), ensure_ascii=False)
    index['sets'][code] = {'source': info.get('source'), 'types': info.get('types', [])}
with open(os.path.join(root, 'index.json'), 'w', encoding='utf-8') as f:
    json.dump(index, f, separators=(',', ':'), ensure_ascii=False)
size = sum(os.path.getsize(os.path.join(root, x)) for x in os.listdir(root))
print(f"{len(data['sets'])} espansioni -> data/boosters ({size / 1e6:.1f} MB, generati il {data['generated'][:10]})")
