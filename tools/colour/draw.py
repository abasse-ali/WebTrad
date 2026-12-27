"""python draw.py <model> <texts of the stories> <stories dir> <first> <last> <texts for real pages> <real pages dir>
Paints the real pages as they come (one text each); between them draws and paints stories, as draw.py. Stops when a file 'stop' is in <stories dir>."""
import sys, os, time, torch, warnings
warnings.filterwarnings('ignore')
from diffusers import Flux2KleinPipeline
from PIL import Image
from safetensors.torch import load_file
model, texts, out, first, last, told_, real = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]), sys.argv[6], sys.argv[7]; W, H = 640, 896; PAINT, DRAW = 2, 4; told = sorted(os.listdir(told_)); t0 = time.time()
pipe = Flux2KleinPipeline.from_pretrained(model, text_encoder=None, tokenizer=None, torch_dtype=torch.bfloat16)
pipe.transformer.enable_layerwise_casting(storage_dtype=torch.float8_e4m3fn, compute_dtype=torch.bfloat16)
pipe.to('cuda'); pipe.set_progress_bar_config(disable=True); print('loaded', round(time.time() - t0), 's', flush=True); t0 = time.time(); stories = painted = 0
def ask(images, text, steps, seed):
    with torch.inference_mode(): return pipe(image=images, prompt_embeds=load_file(text)['e'].cuda()[None], height=H, width=W, num_inference_steps=steps, guidance_scale=1.0, generator=torch.Generator('cpu').manual_seed(seed)).images[0]
def draw(k, what, images, steps, seed, end):
    f, t = f'{out}/{k:05d}_{what}.{end}', f'{texts}/{k:05d}_{what}.safetensors'
    if os.path.exists(f): return Image.open(f).convert('RGB')
    if not os.path.exists(t): return None
    x = ask(images, t, steps, seed); x.save(f, **({'quality': 94} if end == 'jpg' else {})); return x
stop = lambda: os.path.exists(out + '/stop')
def pages():
    global painted
    for f in sorted(os.listdir(real)):
        if stop(): return
        if not f.endswith('_n.png') or os.path.exists(f'{real}/{f[:-6]}_c.jpg'): continue
        k = int(f[:-6]); ask([Image.open(f'{real}/{f}').convert('RGB')], f'{told_}/{told[(k * 7919) % len(told)]}', PAINT, 7).save(f'{real}/{f[:-6]}_c.jpg', quality=94); painted += 1
        if painted % 50 == 0: print(time.strftime('%T'), painted, 'real pages painted', flush=True)
for k in range(first, last):
    pages()
    if stop(): break
    a = draw(k, 'n', None, DRAW, k, 'png'); c = draw(k, 'c', [a], PAINT, 7, 'jpg'); m = draw(k, 'm', [a], DRAW, k + 1, 'png')
    if m is not None: draw(k, 'd', [m], PAINT, 7, 'jpg'); draw(k, 'v', [c], DRAW, k + 2, 'jpg')
    stories += 1
    if stories % 25 == 0: print(time.strftime('%T'), k, stories, 'stories', painted, 'real pages', round(time.time() - t0), 's', flush=True)
print('done', stories, 'stories', painted, 'real pages', round(time.time() - t0), 's')
