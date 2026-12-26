"""Descriptions of manga pages (everyday, adventure, landscapes; everyone dressed), to make examples from."""
import random

WHO = ['a young man with short black hair in a school uniform', 'a young woman with long light hair in a winter coat', 'an old man with a white beard in a robe',
  'a knight in full plate armor with a cape', 'a swordsman with spiky hair and a long coat', 'a mage in a hooded cloak holding a staff', 'a boy with messy hair in a hoodie and jeans',
  'a girl with twin tails in a school uniform with a blazer', 'a tired office worker in a suit and tie', 'a chef in a white jacket', 'a detective in a trench coat and hat', 'a samurai in a kimono and hakama',
  'a ninja with a scarf', 'a basketball player in a team jersey', 'a soldier in combat gear with a helmet', 'a doctor in a white coat with glasses', 'a farmer in overalls and a straw hat',
  'a pirate captain in a long coat', 'a king with a crown and a fur mantle', 'a queen in a long formal dress', 'a grandmother in an apron', 'a blacksmith with a leather apron', 'a muscular warrior in leather armor with a battle axe',
  'an archer in a green hood', 'a pilot in a flight jacket', 'a student with glasses and a backpack', 'a musician with a guitar in a leather jacket', 'a monk in simple robes', 'a mechanic in work clothes', 'a scientist in a lab coat',
  'a woman with short dark hair in a sweater and scarf', 'a man with a ponytail in a yukata', 'a child in a raincoat with an umbrella', 'an elf with long pale hair in a traveling cloak', 'a dwarf with a braided beard and a hammer', 'a robot with a rounded metal body']
DOING = ['running at full speed', 'shouting angrily', 'smiling warmly', 'looking surprised with wide eyes', 'crying', 'drawing a sword', 'sitting and thinking', 'walking calmly', 'pointing ahead', 'laughing', 'fighting an opponent', 'looking up at the sky',
  'eating a bowl of ramen', 'reading a book', 'jumping through the air', 'standing in the rain', 'talking on the phone', 'casting a glowing spell', 'crossing their arms with a serious look', 'whispering a secret', 'driving a car', 'riding a horse', 'climbing stairs', 'sleeping at a desk']
WHERE = ['a dense forest', 'a busy city street with shops', 'a medieval castle hall', 'a classroom with windows', 'a small kitchen', 'a beach with waves', 'a mountain path under big clouds', 'a ruined battlefield', 'a desert with dunes', 'a train station platform',
  'a quiet village with tiled roofs', 'a temple garden with a pond', 'a snowy field', 'an old library', 'a harbor with boats', 'a dark cave with crystals', 'a market full of fruit', 'a rooftop at night with a starry sky', 'a river with a stone bridge', 'an office with computers', 'a grassy hill with flowers',
  'a tavern with wooden tables', 'a space station corridor', 'a stadium full of people', 'a bamboo grove', 'a bedroom with posters', 'a throne room with banners', 'an autumn park with falling leaves', 'a volcano with lava', 'a hospital corridor']
THING = ['a cat', 'a dog', 'a dragon', 'a horse', 'a giant wolf monster', 'a stone golem', 'a motorcycle', 'a car', 'a glowing sword', 'a big explosion with debris', 'fire and sparks', 'a flying bird', 'a wooden chest full of gold', 'a potted plant', 'a sailing ship', 'a cup of coffee', 'a crescent moon', 'a slime monster', 'cherry trees in bloom', 'lightning', 'a castle in the distance', 'a train', 'a treasure map', 'a big tree']
SHOT = ['extreme close-up on a face', 'close-up on a face', 'close-up on the eyes', 'bust shot', 'full body', 'wide shot of the place', 'view from above', 'view from below', 'back view', 'close-up on hands', 'three people talking', 'two faces side by side', 'a crowd', 'dynamic action with speed lines']
STYLE = ['shonen manga', 'seinen manga', 'shojo manga with fine lines', 'classic 1990s manga', 'modern fantasy manga', 'detailed manga with cross-hatching', 'simple slice-of-life manga', 'sports manga', 'manga with bold thick lines', 'manga with large solid black areas']
TONES = ['screentone dots for the shadows', 'gray screentones', 'mostly white with few tones', 'strong black shadows and white highlights', 'gradient screentone in the backgrounds', 'hatching and light gray tones']
LAY = [(1, 'One single full-page panel'), (2, 'A page of two panels'), (3, 'A page of three panels'), (3, 'A page of three wide panels one above the other'), (4, 'A page of four panels of different sizes'), (5, 'A page of five panels of different sizes'), (2, 'A tall page of two big panels')]
SAY = ['round white speech bubbles with short text', 'a few white speech bubbles', 'white speech bubbles and white caption boxes', 'no text', 'one white speech bubble']


def page(r):
    n, lay = r.choice(LAY)
    a, b = r.sample(WHO, 2)
    place = r.choice(WHERE)
    shots = []
    for k in range(n):
        q = r.random()
        if q < 0.62: shots.append(f'{r.choice(SHOT)}: {a if r.random() < 0.65 else b} {r.choice(DOING)}')
        elif q < 0.8: shots.append(f'{r.choice(THING)}')
        else: shots.append(f'wide view of {place}')
    return f'{lay}, set in {place}. ' + ' Then, '.join(shots) + f'. {r.choice(SAY).capitalize()}.', r.choice(STYLE), r.choice(TONES)


def ink(r):
    p, style, tones = page(r)
    return f'A black and white Japanese manga page, {style}, black ink line art on white paper, {tones}, monochrome. {p} White gutters, black panel borders.'


if __name__ == '__main__':
    for n in range(3): print(ink(random.Random(n)), '\n')
