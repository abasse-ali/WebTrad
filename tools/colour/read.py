"""What the model is asked, read by its text reader and kept on disk: python read.py <model> <out dir> <first page> <count>"""
import sys, os, random, time, torch
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ideas import ink
from transformers import AutoTokenizer, Qwen3Model
from safetensors.torch import save_file
model, out, first, count = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
L = 192
# How the pages are coloured: light inks over the drawing. Asked for a coloured page, it painted it again, darker.
PAINT = 'Tint this black and white manga page with light transparent colors, as colored inks laid over the original drawing: light natural skin, blond or brown hair where the hair is light, soft colors on clothes, blue sky, green plants, brown wood. The original blacks, grays, line art, panels, white gutters and white speech bubbles stay exactly the same.'
tok = AutoTokenizer.from_pretrained(model + '/tokenizer')
t0 = time.time()
# Its first 28 layers are enough: what is taken comes out of the 9th, 18th and 27th.
net = Qwen3Model.from_pretrained(model + '/text_encoder', num_hidden_layers=28, dtype=torch.bfloat16, device_map='cuda').eval()
print('loaded', round(time.time() - t0), 's', round(torch.cuda.memory_allocated() / 1e9, 2), 'GB', flush=True)

@torch.inference_mode()
def read(texts):
    chat = [tok.apply_chat_template([{'role': 'user', 'content': t}], tokenize=False, add_generation_prompt=True, enable_thinking=False) for t in texts]
    i = tok(chat, return_tensors='pt', padding='max_length', truncation=True, max_length=L).to('cuda')
    h = net(input_ids=i['input_ids'], attention_mask=i['attention_mask'], output_hidden_states=True, use_cache=False).hidden_states
    return torch.stack([h[k] for k in (9, 18, 27)], 1).permute(0, 2, 1, 3).flatten(2).to(torch.bfloat16).cpu(), int(i['attention_mask'].sum(1).max())

os.makedirs(out, exist_ok=True); save_file({'e': read([PAINT])[0].clone()}, out + '/paint.safetensors')
most = 0
for s in range(first, first + count, 8):
    seeds = list(range(s, min(s + 8, first + count)))
    texts = [ink(random.Random(k)) for k in seeds]
    e, n = read(texts); most = max(most, n)
    for k, x in zip(seeds, e): save_file({'e': x.clone()}, f'{out}/{k:05d}.safetensors')
print(count, 'texts', most, 'tokens at most', round(time.time() - t0), 's')
