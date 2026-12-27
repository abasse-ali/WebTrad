"""Texts read by the text reader of the model, kept on disk: python texts.py <model> <out dir> <tokens> <file: one text a line>   → 00000.safetensors…"""
import sys, os, time, torch
from transformers import AutoTokenizer, Qwen3Model
from safetensors.torch import save_file
model, out, L, texts = sys.argv[1], sys.argv[2], int(sys.argv[3]), [l.strip() for l in open(sys.argv[4], encoding='utf-8') if l.strip()]
tok = AutoTokenizer.from_pretrained(model + '/tokenizer'); t0 = time.time(); net = Qwen3Model.from_pretrained(model + '/text_encoder', num_hidden_layers=28, dtype=torch.bfloat16, device_map='cuda').eval(); os.makedirs(out, exist_ok=True); most = 0
with torch.inference_mode():
    for s in range(0, len(texts), 6):
        chat = [tok.apply_chat_template([{'role': 'user', 'content': t}], tokenize=False, add_generation_prompt=True, enable_thinking=False) for t in texts[s:s + 6]]
        i = tok(chat, return_tensors='pt', padding='max_length', truncation=True, max_length=L).to('cuda'); most = max(most, int(i['attention_mask'].sum(1).max()))
        h = net(input_ids=i['input_ids'], attention_mask=i['attention_mask'], output_hidden_states=True, use_cache=False).hidden_states; e = torch.stack([h[k] for k in (9, 18, 27)], 1).permute(0, 2, 1, 3).flatten(2).to(torch.bfloat16).cpu()
        for k, x in enumerate(e): save_file({'e': x.clone()}, f'{out}/{s + k:05d}.safetensors')
print(len(texts), 'texts,', most, 'tokens at most', round(time.time() - t0), 's')
