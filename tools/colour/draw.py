"""Pairs of pages, black and white then coloured: python draw.py <model> <texts> <out> <first> <last> [w h] ; stops when a file 'stop' is in <out>."""
import sys, os, time, torch, warnings
warnings.filterwarnings('ignore')
from diffusers import Flux2KleinPipeline
from safetensors.torch import load_file
model, texts, out, first, last = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5])
W, H = (int(sys.argv[6]), int(sys.argv[7])) if len(sys.argv) > 7 else (640, 896)
os.makedirs(out, exist_ok=True)
t0 = time.time()
pipe = Flux2KleinPipeline.from_pretrained(model, text_encoder=None, tokenizer=None, torch_dtype=torch.bfloat16)
pipe.transformer.enable_layerwise_casting(storage_dtype=torch.float8_e4m3fn, compute_dtype=torch.bfloat16)
pipe.to('cuda'); pipe.set_progress_bar_config(disable=True)
print('loaded', round(time.time() - t0), 's', round(torch.cuda.memory_allocated() / 1e9, 2), 'GB', flush=True)
paint = load_file(texts + '/paint.safetensors')['e'].cuda()
g = lambda k: torch.Generator('cpu').manual_seed(k)
n = 0; t0 = time.time()
for k in range(first, last):
    if os.path.exists(out + '/stop'): break
    if os.path.exists(f'{out}/{k:05d}_c.jpg'): continue
    e = load_file(f'{texts}/{k:05d}.safetensors')['e'].cuda()[None]
    with torch.inference_mode():
        t = time.time()
        a = pipe(prompt_embeds=e, height=H, width=W, num_inference_steps=4, guidance_scale=1.0, generator=g(k)).images[0]
        t1 = time.time()
        # The same noise each time: what it paints depends on the drawing, as it will for the small network.
        b = pipe(image=a, prompt_embeds=paint, height=H, width=W, num_inference_steps=3, guidance_scale=1.0, generator=g(7)).images[0]
        a.save(f'{out}/{k:05d}_n.png'); b.save(f'{out}/{k:05d}_c.jpg', quality=94)
    n += 1
    if n <= 6 or n % 25 == 0: print(k, round(t1 - t, 1), '+', round(time.time() - t1, 1), 's ; mean', round((time.time() - t0) / n, 1), 's ; most', round(torch.cuda.max_memory_allocated() / 1e9, 2), 'GB', flush=True)
print('done', n, round(time.time() - t0), 's')
