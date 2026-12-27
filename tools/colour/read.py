"""Texts read by the text reader of the model, kept on disk: python read.py <model> <out dir> <first> <count> <template file> <full: one story in how many has another page and a cover>"""
import sys, os, time, torch
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ideas import page, second, cover
from transformers import AutoTokenizer, Qwen3Model
from safetensors.torch import save_file
model, out, first, count, way, full = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), open(sys.argv[5], encoding='utf-8').read().strip(), float(sys.argv[6])
tok = AutoTokenizer.from_pretrained(model + '/tokenizer'); t0 = time.time()
net = Qwen3Model.from_pretrained(model + '/text_encoder', num_hidden_layers=28, dtype=torch.bfloat16, device_map='cuda').eval()
print('loaded', round(time.time() - t0), 's', round(torch.cuda.memory_allocated() / 1e9, 2), 'GB', flush=True); most = {}
@torch.inference_mode()
def read(texts, L):
    chat = [tok.apply_chat_template([{'role': 'user', 'content': t}], tokenize=False, add_generation_prompt=True, enable_thinking=False) for t in texts]
    i = tok(chat, return_tensors='pt', padding='max_length', truncation=True, max_length=L).to('cuda')
    h = net(input_ids=i['input_ids'], attention_mask=i['attention_mask'], output_hidden_states=True, use_cache=False).hidden_states
    return torch.stack([h[k] for k in (9, 18, 27)], 1).permute(0, 2, 1, 3).flatten(2).to(torch.bfloat16).cpu(), int(i['attention_mask'].sum(1).max())
os.makedirs(out, exist_ok=True); whole = lambda k: (k * .6180339887) % 1 < full
def write(name, ks, texts, L):
    for s in range(0, len(ks), 6):
        e, n = read(texts[s:s + 6], L); most[name] = max(most.get(name, 0), n)
        for k, x in zip(ks[s:s + 6], e): save_file({'e': x.clone()}, f'{out}/{k:05d}_{name}.safetensors')
ks = list(range(first, first + count)); some = [k for k in ks if whole(k)]
write('n', ks, [page(k)[0] for k in ks], 288); write('c', ks, [way.replace('{}', page(k)[1]) for k in ks], 352)
write('m', some, [second(k)[0] for k in some], 352); write('d', some, [way.replace('{}', second(k)[1]) for k in some], 352); write('v', some, [cover(k) for k in some], 192)
print(count, 'stories,', len(some), 'of them whole,', most, 'tokens at most', round(time.time() - t0), 's')
