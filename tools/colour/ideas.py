"""What to draw, and in what colours: each character has its own, the same in every panel. page(k) → (what is asked for the page in black and white, what is asked to paint it)"""
import random

# What a grey of the drawing can be: a white coat is not painted navy blue, nor a dark one cream.
HAIR = {'light': {'blond': 10, 'golden blond': 9, 'silver': 6, 'white': 6, 'pink': 5, 'light blue': 4, 'light brown': 7, 'strawberry blond': 4, 'lavender': 3, 'orange': 3, 'pale green': 1},
  'gray-toned': {'chestnut brown': 10, 'dark brown': 8, 'auburn': 6, 'red': 7, 'blue': 5, 'purple': 5, 'green': 3, 'orange': 3, 'light brown': 6, 'ash gray': 3, 'teal': 2, 'burgundy': 3}}
CLOTH = {'white': {'white': 34, 'cream': 6, 'light blue': 8, 'pale yellow': 5, 'pink': 4, 'light gray': 6, 'beige': 6, 'mint green': 4, 'lavender': 4, 'sky blue': 4, 'orange': 3, 'red': 4, 'yellow': 4, 'light green': 3, 'turquoise': 2},
  'gray': {'red': 8, 'crimson': 4, 'orange': 4, 'olive green': 4, 'forest green': 6, 'teal': 5, 'royal blue': 9, 'navy blue': 7, 'purple': 6, 'brown': 8, 'tan': 5, 'burgundy': 5, 'mustard yellow': 4, 'gray': 7, 'khaki': 4, 'magenta': 2, 'pink': 2, 'turquoise': 3, 'slate blue': 5}}
SKIN = ['fair peach skin'] * 5 + ['light peach skin'] * 4 + ['warm light skin'] * 4
DARK = ['brown skin', 'dark brown skin', 'tan skin']
draw_of = lambda r, d: r.choices(list(d), list(d.values()))[0]

# who, hair as drawn (None: not seen), what they wear (each piece takes a colour; a fixed one after '=')
PEOPLE = [
  ('a teenage boy', ['short messy {} hair', 'spiky {} hair', 'short {} hair', 'medium-length {} hair'], [['school blazer', 'tie', 'pants=gray'], ['hoodie', 'jeans=blue'], ['T-shirt', 'open shirt', 'pants'], ['school uniform jacket with a high collar=black'], ['track jacket', 'track pants']]),
  ('a teenage girl', ['long {} hair', 'short {} bob hair', '{} hair in twin tails', '{} hair in a ponytail', 'long wavy {} hair'], [['school blazer', 'ribbon', 'pleated skirt'], ['sailor school uniform with a wide collar', 'scarf'], ['sweater', 'long skirt'], ['cardigan', 'dress'], ['hoodie', 'jeans=blue']]),
  ('a young man', ['short {} hair', 'swept-back {} hair', 'shaggy {} hair', '{} hair tied in a ponytail'], [['long coat', 'shirt', 'pants'], ['suit', 'tie', 'shirt=white'], ['leather jacket', 'T-shirt', 'jeans=dark blue'], ['sweater', 'scarf', 'pants'], ['work jacket', 'pants']]),
  ('a young woman', ['long {} hair', '{} hair in a bun', 'short {} hair', 'long straight {} hair'], [['winter coat', 'scarf'], ['blouse', 'long skirt'], ['turtleneck sweater', 'pants'], ['suit jacket', 'shirt=white', 'skirt'], ['long dress']]),
  ('an old man', ['a {} beard and thin hair', 'short {} hair and a moustache'], [['robe', 'belt'], ['vest', 'shirt', 'pants'], ['kimono'], ['coat', 'hat']]),
  ('an old woman', ['{} hair in a bun'], [['cardigan', 'long dress'], ['kimono', 'apron=white'], ['shawl', 'dress']]),
  ('a middle-aged man', ['short {} hair and a stubble beard', 'slicked-back {} hair'], [['suit', 'tie', 'shirt=white'], ['work clothes', 'cap'], ['trench coat', 'hat', 'shirt'], ['apron', 'shirt']]),
  ('a knight', ['short {} hair', None], [['steel plate armor=silver', 'cape'], ['plate armor', 'cape', 'gloves=brown'], ['plate armor=silver', 'surcoat']]),
  ('a swordsman', ['spiky {} hair', 'long {} hair', '{} hair tied high'], [['long coat', 'belt=brown', 'pants'], ['kimono', 'hakama pants'], ['leather armor=brown', 'cape', 'shirt']]),
  ('a mage', ['long {} hair', 'short {} hair', None], [['hooded cloak', 'robe'], ['robe with ornaments', 'pointed hat']]),
  ('a warrior', ['long {} hair and a beard', 'short {} hair'], [['leather armor=brown', 'fur mantle', 'pants'], ['tunic', 'metal shoulder guards=silver', 'pants']]),
  ('a ninja', ['spiky {} hair', None], [['ninja outfit', 'scarf'], ['ninja outfit', 'headband', 'arm guards=silver']]),
  ('a football player', ['short {} hair', 'spiky {} hair', 'shaggy {} hair'], [['football jersey', 'shorts=white', 'socks'], ['football jersey', 'shorts', 'socks'], ['striped football jersey', 'shorts=black', 'socks']]),
  ('a football player', ['short {} hair', 'messy {} hair', 'medium-length {} hair', '{} hair with a headband'], [['tight sports bodysuit with stripes', 'football boots'], ['football jersey with a number', 'shorts', 'captain armband']]),
  ('a football player', ['spiky {} hair', 'slicked-back {} hair', 'curly {} hair'], [['football jersey with a number', 'shorts', 'long socks'], ['training vest', 'T-shirt', 'shorts']]),
  ('a goalkeeper', ['short {} hair'], [['long-sleeved jersey', 'gloves', 'shorts']]),
  ('a coach', ['short {} hair', '{} hair with glasses'], [['tracksuit', 'whistle'], ['suit', 'tie', 'shirt=white']]),
  ('a volleyball player', ['short {} hair', '{} hair in a ponytail'], [['jersey with a number', 'shorts', 'knee pads']]),
  ('a baseball player', ['short {} hair'], [['baseball uniform', 'cap']]),
  ('a basketball player', ['short {} hair', 'spiky {} hair'], [['sleeveless basketball jersey', 'shorts']]),
  ('a boxer', ['short {} hair'], [['boxing gloves', 'trunks', 'tank top']]),
  ('a soldier', ['short {} hair', None], [['combat gear', 'helmet'], ['military uniform', 'cap']]),
  ('a doctor', ['short {} hair', '{} hair in a ponytail'], [['doctor coat=white', 'shirt', 'tie']]),
  ('a chef', ['short {} hair'], [['chef jacket=white', 'neckerchief', 'apron']]),
  ('a king', ['long {} hair and a beard'], [['mantle with white fur', 'tunic', 'crown=gold']]),
  ('a princess', ['long wavy {} hair'], [['long formal dress', 'tiara=gold'], ['long formal dress', 'cape']]),
  ('a pirate captain', ['long {} hair', 'a {} beard'], [['long coat', 'hat', 'shirt=white', 'sash']]),
  ('an elf', ['long straight {} hair'], [['traveling cloak', 'tunic', 'boots=brown']]),
  ('a dwarf', ['a long braided {} beard'], [['tunic', 'leather belt=brown', 'helmet=silver']]),
  ('a young child', ['short {} hair', '{} hair in pigtails'], [['raincoat', 'boots'], ['T-shirt', 'shorts'], ['sweater', 'pants']]),
  ('a scientist', ['messy {} hair', '{} hair in a bun'], [['lab coat=white', 'sweater', 'pants']]),
  ('a pilot', ['short {} hair'], [['flight jacket', 'scarf', 'pants'], ['space suit', 'helmet']]),
  ('a musician', ['long {} hair', 'spiky {} hair'], [['leather jacket=black', 'T-shirt', 'guitar']]),
  ('a merchant', ['curly {} hair', None], [['turban', 'robe', 'vest']]),
  ('a teenage boy', ['short {} hair and glasses', 'long bangs of {} hair over the eyes'], [['school shirt', 'tie', 'pants'], ['jacket', 'scarf', 'jeans=blue']]),
  ('a teenage girl', ['short {} hair with a hair clip', 'long {} hair with a ribbon'], [['school shirt', 'vest', 'pleated skirt'], ['winter coat', 'scarf', 'boots']]),
  ('a robot', [None], [['metal body', 'glowing eyes']]),
  ('a demon with horns', ['long {} hair', 'short {} hair'], [['dark cloak', 'armor'], ['robe', 'belt']]),
]
DOING = ['running at full speed', 'shouting angrily', 'smiling warmly', 'looking surprised with wide eyes', 'crying', 'sitting and thinking', 'walking calmly', 'pointing ahead', 'laughing', 'looking up at the sky', 'eating a bowl of noodles', 'reading a book', 'jumping through the air', 'standing in the rain', 'talking on the phone',
  'crossing their arms with a serious look', 'whispering', 'climbing stairs', 'waving a hand', 'holding out an open hand', 'clenching a fist', 'covering their mouth with a hand', 'holding a cup with both hands', 'with a hand on their chin', 'with their head in their hands', 'reaching out with one arm', 'sweating nervously', 'grinning confidently', 'looking back over their shoulder', 'kneeling on the ground', 'leaning on a wall', 'bowing', 'adjusting their glasses', 'looking away sadly', 'gritting their teeth']
FIGHT = ['drawing a sword', 'fighting an opponent', 'casting a glowing spell', 'blocking a blow', 'throwing a punch', 'swinging a weapon', 'being thrown back by a shock wave']
SPORT = ['shooting at the goal', 'leaping for a high ball', 'tackling an opponent', 'staring at the goal with intense eyes', 'shouting to the team', 'kicking a ball', 'running after a ball', 'celebrating with raised arms', 'dribbling a ball', 'sliding on the ground', 'out of breath, hands on their knees']
PLACES = [  # as drawn, then its colours, a few of them: those of plain daylight most of the time
  ('a dense forest', ['green leaves, brown trunks', 'fresh green leaves, pale light', 'dark green trees, soft light']), ('a city street with shops', ['light gray buildings, gray asphalt, blue sky', 'cream and light brown buildings, gray road', 'colorful shop signs, beige walls, pale blue sky']),
  ('a castle hall', ['gray stone, blue banners', 'light brown stone, red carpet']), ('a classroom with windows', ['cream walls, wooden desks, light blue sky outside', 'pale green board, white walls, wooden desks', 'light gray walls, light wooden desks']), ('a kitchen', ['white tiles, light wooden cupboards', 'mint green cupboards, white walls']),
  ('a beach', ['turquoise sea, pale sand, blue sky']), ('a mountain path', ['blue sky, white clouds, green grass, gray rocks', 'green hills, gray-blue mountains, pale sky']), ('a ruined battlefield', ['brown earth, gray smoke, pale sky', 'gray ruins, dusty beige ground']), ('a desert', ['pale yellow sand, blue sky', 'beige sand, light sky']),
  ('a train station platform', ['gray platform, yellow line, green train', 'light gray platform, blue train, pale sky']), ('a village with tiled roofs', ['brown roofs, white walls, blue sky', 'gray roofs, wooden walls, green trees']), ('a garden with a pond', ['green pond, pink flowers, gray stones', 'blue-green water, green trees, gray stones']), ('a snowy field', ['white snow with pale blue shadows, light sky']),
  ('an old library', ['brown shelves, books of many colors, soft light', 'dark wooden shelves, beige walls']), ('a harbor with boats', ['blue sea, white boats, blue sky', 'gray-blue sea, red and white boats, pale sky']), ('a cave with crystals', ['gray-blue rock, glowing blue crystals', 'gray rock, green crystals']), ('a market', ['fruit of many colors, striped awnings, beige ground']),
  ('a rooftop at night', ['deep blue night sky, yellow windows', 'dark blue sky, gray roof']), ('a river with a stone bridge', ['blue-green water, gray stone, green banks']), ('an office', ['light gray walls, gray desks, blue screens', 'white walls, light wooden desks, green plants']), ('a hill with flowers', ['green grass, red and yellow flowers, blue sky']),
  ('a tavern', ['brown wood, warm yellow light', 'dark wooden beams, beige walls']), ('a spaceship corridor', ['white panels, blue lights', 'gray metal, pale light']), ('a stadium', ['bright green pitch, colorful crowd, blue sky', 'green pitch, gray stands, pale blue sky', 'green pitch at night, white floodlights, dark blue sky']), ('a gymnasium', ['light wooden floor, white walls', 'light wooden floor, pale green walls']),
  ('a bamboo grove', ['light green bamboo, soft light']), ('a bedroom', ['light blue walls, wooden floor', 'white walls, light wooden furniture', 'beige walls, green blanket', 'pale pink walls, white furniture']), ('a throne room', ['gray stone, red banners, gold ornaments', 'white marble, purple banners']), ('a park', ['green trees, beige path, blue sky', 'green lawn, gray path, pale sky', 'red and orange autumn leaves, brown path']),
  ('a volcano', ['dark rock, orange lava']), ('a hospital corridor', ['white and pale green walls', 'pale blue walls, gray floor']), ('a living room', ['green sofa, wooden floor, cream walls', 'gray sofa, yellow cushions, white walls', 'light brown sofa, white walls, green plant']), ('a street at night', ['dark blue night, yellow street lamps', 'dark blue night, blue and pink neon signs']),
  ('an empty white background', ['white background', 'white background', 'a very pale blue background', 'a very pale beige background', 'a very pale pink background']), ('an abstract background of speed lines', ['white background with gray speed lines', 'pale blue speed lines', 'pale yellow speed lines', 'red speed lines']),
  ('a school corridor with lockers', ['cream walls, gray floor, light blue lockers', 'white walls, light wooden floor']), ('an old Japanese house with tatami', ['straw-colored tatami, brown wood, white paper doors']), ('a convenience store', ['white shelves, products of many colors, white light']), ('a construction site', ['gray concrete, yellow machines, pale sky']),
  ('a suburban street with houses and power lines', ['beige and gray houses, gray road, blue sky', 'white houses, green hedges, light blue sky']), ('a computer room full of cables and screens', ['gray machines, blue screens, beige walls', 'dark gray racks, green lights, white walls']), ('a workshop full of tools', ['brown workbench, gray tools, cream walls']),
]
# (With those the network saw wood in every grey: rooms of many colours, from story 10480 on.)
ROOMS = [
  ('a dense forest', ['green leaves, brown trunks', 'fresh green leaves, gray trunks, pale light', 'blue-green trees, white mist']), ('a city street with shops', ['light gray buildings, gray asphalt, blue sky', 'white and pale blue buildings, gray road', 'colorful shop signs, white walls, pale blue sky', 'pink and mint green shop fronts, gray road']),
  ('a castle hall', ['gray stone, blue banners', 'white stone, red carpet', 'blue-gray stone, purple banners']), ('a classroom with windows', ['white walls, gray steel desks, light blue curtains', 'pale green board, white walls, light wooden desks', 'light blue walls, white desks, green trees outside', 'cream walls, dark green board, gray desks']), ('a kitchen', ['white tiles, light blue cupboards', 'mint green cupboards, white walls', 'gray steel counters, white tiles', 'pale yellow walls, white cupboards']),
  ('a beach', ['turquoise sea, pale sand, blue sky']), ('a mountain path', ['blue sky, white clouds, green grass, gray rocks', 'green hills, gray-blue mountains, pale sky']), ('a ruined battlefield', ['gray ruins, gray smoke, pale sky', 'gray rubble, dusty beige ground, blue sky', 'dark gray ground, blue-gray sky']), ('a desert', ['pale yellow sand, blue sky']),
  ('a train station platform', ['gray platform, yellow line, green train', 'light gray platform, blue train, pale sky', 'white walls, red train, gray floor']), ('a village with tiled roofs', ['blue-gray roofs, white walls, blue sky', 'red roofs, white walls, green trees', 'gray roofs, cream walls, green trees']), ('a garden with a pond', ['green pond, pink flowers, gray stones', 'blue-green water, green trees, gray stones']), ('a snowy field', ['white snow with pale blue shadows, light sky']),
  ('an old library', ['white shelves, books of many colors, gray floor', 'dark green shelves, books of many colors, cream walls', 'brown shelves, books of many colors, soft light']), ('a harbor with boats', ['blue sea, white boats, blue sky', 'gray-blue sea, red and white boats, pale sky']), ('a cave with crystals', ['gray-blue rock, glowing blue crystals', 'gray rock, green crystals', 'violet-gray rock, pink crystals']), ('a market', ['fruit of many colors, striped awnings, gray ground', 'red and white awnings, green vegetables, gray street']),
  ('a rooftop at night', ['deep blue night sky, yellow windows', 'dark blue sky, gray roof']), ('a river with a stone bridge', ['blue-green water, gray stone, green banks']), ('an office', ['light gray walls, gray desks, blue screens', 'white walls, white desks, green plants', 'pale blue walls, gray desks, navy blue chairs']), ('a hill with flowers', ['green grass, red and yellow flowers, blue sky']),
  ('a tavern', ['gray stone walls, dark wood, white candles', 'dark green walls, wooden tables', 'cream walls, dark wooden beams']), ('a spaceship corridor', ['white panels, blue lights', 'gray metal, pale light', 'dark gray metal, green lights']), ('a stadium', ['bright green pitch, colorful crowd, blue sky', 'green pitch, gray stands, pale blue sky', 'green pitch at night, white floodlights, dark blue sky']), ('a gymnasium', ['light wooden floor, white walls', 'pale green floor, white walls', 'blue floor, light gray walls']),
  ('a bamboo grove', ['light green bamboo, soft light']), ('a bedroom', ['light blue walls, white furniture', 'white walls, gray furniture, blue blanket', 'pale green walls, white bed', 'pale pink walls, white furniture', 'lavender walls, light furniture, yellow lamp']), ('a throne room', ['gray stone, red banners, gold ornaments', 'white marble, blue banners', 'white marble, purple banners']), ('a park', ['green trees, beige path, blue sky', 'green lawn, gray path, pale sky', 'pink cherry trees, green lawn, pale blue sky']),
  ('a volcano', ['dark gray rock, orange lava, gray sky']), ('a hospital corridor', ['white and pale green walls', 'pale blue walls, gray floor']), ('a living room', ['green sofa, white walls, gray floor', 'gray sofa, yellow cushions, white walls', 'blue sofa, cream walls, green plant', 'red sofa, light gray walls']), ('a street at night', ['dark blue night, yellow street lamps', 'dark blue night, blue and pink neon signs', 'teal night, white street lamps']),
  ('an empty white background', ['white background', 'white background', 'a very pale blue background', 'a very pale green background', 'a very pale pink background', 'a very pale yellow background']), ('an abstract background of speed lines', ['white background with gray speed lines', 'pale blue speed lines', 'pale yellow speed lines', 'red speed lines', 'pale violet speed lines']),
  ('a school corridor with lockers', ['white walls, gray floor, light blue lockers', 'white walls, pale green lockers', 'cream walls, red lockers, gray floor']), ('an old Japanese house with tatami', ['pale green tatami, dark wood, white paper doors', 'straw-colored tatami, brown wood, white paper doors']), ('a convenience store', ['white shelves, products of many colors, white light', 'white and green shelves, products of many colors']), ('a construction site', ['gray concrete, yellow machines, pale sky', 'gray concrete, orange cones, blue sky']),
  ('a suburban street with houses and power lines', ['beige and gray houses, gray road, blue sky', 'white houses, green hedges, light blue sky', 'pale blue and pink houses, gray road']), ('a computer room full of cables and screens', ['light gray machines, blue screens, white walls', 'dark gray racks, green lights, white walls', 'white computers, gray desks, pale blue walls']), ('a workshop full of tools', ['gray workbench, red and blue tools, white walls', 'green machines, gray floor, cream walls']),
  ('a club room full of boxes, posters and shelves', ['white walls, gray metal shelves, colorful posters', 'pale blue walls, white shelves, cardboard boxes', 'light green walls, gray desks, red posters']), ('a small apartment', ['white walls, gray sofa, blue curtains', 'pale yellow walls, white shelves, green curtains']), ('a laboratory', ['white tables, blue liquids, gray machines', 'pale green walls, white tables']), ('a meeting room', ['white walls, gray table, blue chairs', 'light gray walls, white table, green plant']),
]
# (Those of the first 400 stories had too many sunsets, and the network saw orange everywhere.)
OLD_PLACES = [  # as drawn, then its colours, a few of them
  ('a dense forest', ['green leaves, brown trunks', 'dark green trees, yellow light', 'autumn trees in red and orange']), ('a city street with shops', ['colorful shop signs, gray asphalt, blue sky', 'beige and brick-red buildings', 'warm evening light, orange sky']),
  ('a castle hall', ['warm brown stone, red carpets, golden light', 'gray stone, blue banners']), ('a classroom with windows', ['pale green board, wooden desks, light blue sky outside', 'cream walls, wooden desks, warm afternoon light']), ('a kitchen', ['white tiles, wooden cupboards, yellow light', 'mint green cupboards, red pots']),
  ('a beach', ['turquoise sea, golden sand, blue sky', 'orange sunset over a purple sea']), ('a mountain path', ['blue sky, white clouds, green grass, gray rocks', 'pink dawn sky, violet mountains']), ('a ruined battlefield', ['brown dust, orange sky', 'gray smoke, red glow']), ('a desert', ['orange sand, blue sky', 'yellow sand, pink evening sky']),
  ('a train station platform', ['gray platform, yellow line, green train', 'evening light, red train']), ('a village with tiled roofs', ['red roofs, white walls, blue sky', 'brown roofs, green hills']), ('a garden with a pond', ['green pond, pink flowers, gray stones', 'red maple leaves, blue water']), ('a snowy field', ['white snow with pale blue shadows, light sky']),
  ('an old library', ['brown shelves, books of many colors, warm lamps']), ('a harbor with boats', ['blue sea, red and white boats', 'orange sunset, dark blue water']), ('a cave with crystals', ['violet rock, glowing blue crystals', 'brown rock, green crystals']), ('a market', ['red, yellow and green fruit, striped awnings']),
  ('a rooftop at night', ['deep blue night sky, yellow windows', 'purple night sky, neon lights']), ('a river with a stone bridge', ['blue-green water, gray stone, green banks']), ('an office', ['light gray walls, blue screens, wooden desks', 'white walls, green plants']), ('a hill with flowers', ['green grass, red and yellow flowers, blue sky']),
  ('a tavern', ['brown wood, orange lantern light']), ('a spaceship corridor', ['white panels, blue lights', 'gray metal, red warning lights']), ('a stadium', ['bright green pitch, colorful crowd, blue sky', 'green pitch at night, white floodlights, dark blue sky']), ('a gymnasium', ['orange wooden floor, white walls']), ('a bamboo grove', ['light green bamboo, soft yellow light']),
  ('a bedroom', ['light blue walls, wooden floor, colorful posters', 'pink walls, white furniture', 'beige walls, green blanket']), ('a throne room', ['red banners, gold ornaments, gray stone', 'purple banners, white marble']), ('a park in autumn', ['red and orange leaves, brown path']), ('a volcano', ['glowing orange lava, dark rock, red sky']), ('a hospital corridor', ['white and pale green walls', 'pale blue walls, gray floor']),
  ('a living room', ['green sofa, wooden floor, cream walls', 'gray sofa, yellow cushions, white walls']), ('a street at night', ['dark blue night, yellow street lamps', 'violet night, red and blue neon signs']), ('an empty white background', ['a soft pastel color behind them', 'pale yellow background', 'pale pink background', 'pale blue background', 'white background']), ('an abstract background of speed lines', ['red and orange speed lines', 'blue speed lines', 'yellow speed lines', 'purple speed lines']),
]
THINGS = [('a cat', ['orange tabby', 'gray', 'black and white', 'cream']), ('a dog', ['brown', 'golden', 'white and brown']), ('a dragon', ['red scales', 'green scales', 'blue scales, yellow eyes', 'golden scales']), ('a horse', ['brown', 'white', 'dark bay']), ('a giant wolf monster', ['gray fur, yellow eyes', 'dark blue fur, red eyes']), ('a stone golem', ['gray stone, green moss', 'brown rock, glowing orange cracks']),
  ('a motorcycle', ['red', 'black and yellow', 'blue']), ('a car', ['red', 'white', 'yellow', 'blue']), ('a sword', ['silver blade, golden hilt, red grip', 'glowing blue blade']), ('a big explosion', ['yellow and orange fire, gray smoke']), ('fire and sparks', ['orange and yellow flames', 'blue flames']), ('a bird', ['blue', 'white', 'red and green']), ('a chest full of gold', ['brown wood, golden coins']),
  ('a potted plant', ['green leaves, orange pot']), ('a sailing ship', ['brown hull, white sails, blue sea']), ('a cup of coffee', ['white cup, brown coffee, red saucer', 'yellow cup']), ('the moon', ['pale yellow moon in a dark blue sky']), ('a slime monster', ['green', 'blue', 'pink']), ('cherry trees in bloom', ['pink blossoms, brown trunks, light blue sky']), ('lightning', ['yellow lightning in a purple sky', 'white-blue lightning']),
  ('a castle in the distance', ['white walls, blue roofs, green hills', 'gray walls, red flags']), ('a train', ['green and cream', 'silver with a red stripe']), ('a map', ['yellowed paper, red marks']), ('a big tree', ['green leaves, brown trunk']), ('a football', ['white and black']), ('a table full of food', ['brown meat, green salad, red tomatoes, yellow bread']), ('a sky with clouds', ['bright blue sky, white clouds', 'orange evening sky', 'gray stormy sky']), ('a phone', ['black phone with a blue screen']), ('a row of houses', ['walls of several colors, red roofs'])]
SHOT = ['seen small in a wide empty panel', 'drawn small and simplified, comic style', 'face half in black shadow', 'extreme close-up on a face', 'close-up on a face', 'close-up on a face', 'close-up on the eyes', 'bust shot', 'bust shot', 'half-length shot', 'full body', 'full body', 'seen from above', 'seen from below', 'seen from behind', 'profile view', 'dynamic action with speed lines']
HANDS = ['close-up on a hand holding {}', 'close-up on two hands shaking', 'close-up on a clenched fist', 'close-up on an open hand', 'close-up on a hand gripping an arm', 'close-up on fingers pressing a button', 'close-up on hands holding each other']
HELD = ['a letter', 'a phone', 'a pen', 'a cup', 'a sword hilt', 'a key', 'a coin', 'a book', 'a small box', 'chopsticks', 'a photo']
STYLE = ['shonen manga', 'shonen manga', 'seinen manga', 'shojo manga with fine lines', 'classic 1990s manga', 'classic 1980s manga', 'modern fantasy manga', 'detailed manga with cross-hatching', 'simple slice-of-life manga', 'sports manga with dynamic poses', 'manga with bold thick lines', 'manga with large solid black areas', 'manga with sharp angular faces and heavy blacks', 'clean digital manga', 'children manga with round simple shapes', 'dark horror manga', 'rough sketchy manga']
TONES = ['screentone dots for the shadows', 'gray screentones', 'mostly white with few tones', 'mostly white, no tones, only lines', 'strong black shadows and white highlights', 'gradient screentones in the backgrounds', 'hatching and light gray tones', 'dark gray tones and heavy blacks']
LAY = [(1, 'One single full-page panel'), (2, 'A page of two panels'), (2, 'A tall page of two big panels'), (3, 'A page of three panels'), (3, 'A page of three wide panels one above the other'), (4, 'A page of four panels of different sizes'), (4, 'A page of four panels of different sizes'), (5, 'A page of five panels of different sizes'), (5, 'A page of five slanted panels'), (6, 'A page of six panels')]
MORE = [(5, 'A dense page of five panels'), (6, 'A dense page of six small panels'), (6, 'A page of six panels of different sizes'), (7, 'A dense page of seven small panels')]
SAY = ['round white speech bubbles with short text', 'a few white speech bubbles', 'white speech bubbles and white caption boxes', 'no text', 'one white speech bubble', 'white speech bubbles and big handwritten sound effects']

# (From story 12000 on: the manga of today, dense pages, and colours that are not brown: with the others, whatever nothing told was brown or teal.)
TODAY = 12000
BRIGHT = {'white': {'white': 26, 'light blue': 8, 'pale yellow': 7, 'pink': 7, 'mint green': 7, 'lavender': 6, 'sky blue': 7, 'light orange': 4, 'yellow': 6, 'light green': 6, 'turquoise': 4, 'red': 4, 'coral pink': 4, 'light gray': 4},
  'gray': {'red': 11, 'crimson': 6, 'orange': 7, 'golden yellow': 7, 'green': 8, 'emerald green': 5, 'forest green': 4, 'royal blue': 11, 'navy blue': 8, 'sky blue': 6, 'purple': 9, 'violet': 5, 'pink': 6, 'magenta': 5, 'turquoise': 4, 'teal': 3, 'burgundy': 4, 'gray': 4, 'brown': 3}}
LOCKS = {'light': {'blond': 11, 'golden blond': 9, 'silver': 7, 'white': 4, 'pink': 9, 'light blue': 8, 'light brown': 4, 'strawberry blond': 5, 'lavender': 7, 'orange': 5, 'pale green': 4},
  'gray-toned': {'chestnut brown': 8, 'dark brown': 5, 'auburn': 5, 'red': 10, 'blue': 10, 'purple': 9, 'green': 6, 'orange': 6, 'ash gray': 3, 'teal': 3, 'burgundy': 4, 'dark pink': 5}}
ROOMS2 = [
  ('a classroom with windows', ['white walls, light blue curtains, pale green board', 'pale yellow walls, green board, light gray desks', 'light blue walls, white desks, blue sky outside', 'pale pink walls, blue chairs, green trees outside']), ('a school corridor', ['white walls, blue lockers, pale green floor', 'pale yellow walls, red lockers, gray floor', 'mint green walls, white floor']),
  ('a school rooftop', ['bright blue sky, white clouds, gray floor, green fence', 'pink and orange evening sky, violet-gray floor']), ('a city street with shops', ['colorful shop signs in red, yellow and blue, white walls, blue sky', 'pink, yellow and mint green shop fronts, gray road', 'white and pale blue buildings, green trees, gray road']),
  ('a bedroom', ['light blue walls, white furniture, yellow blanket', 'pale pink walls, white bed, purple cushions', 'pale green walls, blue bed, red posters', 'lavender walls, light furniture, green plant']), ('a living room', ['green sofa, white walls, red carpet', 'blue sofa, pale yellow walls, green plant', 'orange sofa, white walls, light blue curtains']),
  ('a convenience store', ['white and green shelves, products of many colors', 'white and blue shelves, products of many colors, red baskets']), ('a cafe', ['mint green walls, white tables, pink cushions', 'pale yellow walls, blue chairs, green plants', 'white walls, red chairs, colorful cakes']), ('a kitchen', ['white tiles, light blue cupboards, red pots', 'yellow cupboards, white walls, green vegetables']),
  ('a park', ['bright green trees, pink flowers, light gray path, blue sky', 'pink cherry trees, green lawn, pale blue sky']), ('a dense forest', ['fresh green leaves, blue-green shadows, gray trunks', 'emerald green trees, golden light']), ('a medieval fantasy town', ['red roofs, white walls, blue sky, colorful banners', 'blue roofs, cream walls, green trees']),
  ('a castle hall', ['white marble, red carpet, golden ornaments', 'blue-gray stone, purple banners, golden light']), ('a dungeon', ['blue-gray stone, glowing green crystals', 'violet-gray stone, orange torches', 'dark teal stone, pale blue light']), ('a guild hall full of adventurers', ['gray stone walls, red and blue flags, light wooden tables', 'pale green walls, colorful clothes, golden lamps']),
  ('a ruined battlefield', ['gray rubble, blue sky, orange flames', 'violet-gray ground, red sky']), ('a grass plain', ['bright green grass, deep blue sky, white clouds']), ('a beach', ['turquoise sea, pale sand, blue sky, colorful parasols']), ('a stadium', ['bright green pitch, colorful crowd, blue sky', 'green pitch at night, white floodlights, dark blue sky']), ('a gymnasium', ['light orange floor, white walls, blue mats', 'green floor, white walls, red lines']),
  ('an arcade', ['purple and blue neon light, colorful machines', 'dark blue room, pink and cyan screens']), ('a street at night', ['dark blue night, pink and cyan neon signs', 'violet night, yellow windows']), ('a train', ['green seats, white walls, blue sky outside', 'red seats, pale gray walls']), ('an office', ['white walls, blue chairs, green plants', 'light gray walls, orange chairs, blue screens']), ('a laboratory', ['white tables, green and blue liquids, gray machines', 'pale blue walls, red cables, white machines']), ('a spaceship', ['white panels, blue lights, orange seats', 'dark blue room, green screens']),
  ('a festival with stalls', ['red and yellow lanterns, dark blue night, colorful stalls']), ('a shrine', ['red gate, green trees, gray stones, blue sky']), ('a hospital room', ['white and mint green walls, blue curtains', 'pale pink walls, white sheets']), ('an empty white background', ['white background', 'white background', 'a pale yellow background', 'a pale blue background', 'a pale pink background', 'a pale green background', 'a lavender background']), ('an abstract background of speed lines', ['yellow and orange speed lines', 'blue speed lines', 'red speed lines', 'violet and pink speed lines', 'white background with gray speed lines']),
]
STYLES = ['modern shonen manga with clean digital inking', 'modern shonen manga with clean digital inking', 'romantic comedy manga with clean lines and screentones', 'romantic comedy manga with clean lines and screentones', 'modern isekai fantasy manga', 'battle shonen manga with dramatic shading', 'sports manga with dynamic poses', 'school slice-of-life manga', 'shojo manga with big eyes and sparkling screentones', 'dark fantasy manga with detailed hatching', 'comedy manga with simple expressive faces', 'science-fiction manga with detailed machines', 'cooking manga', 'mystery manga', 'girls band slice-of-life manga', 'delinquent manga with sharp faces and heavy blacks']
TONED = ['screentones on hair and clothes', 'screentones on the backgrounds', 'gray screentones everywhere, white highlights', 'mostly white with light screentones', 'gradient screentones', 'dotted screentones and solid blacks', 'mostly white, only lines and solid blacks']
DENSE = [(4, 'A page of four panels of different sizes'), (4, 'A page of four panels of different sizes'), (5, 'A page of five panels of different sizes'), (5, 'A page of five slanted panels'), (6, 'A page of six panels'), (6, 'A dense page of six small panels'), (7, 'A dense page of seven small panels'), (3, 'A page of three panels'), (2, 'A page of two panels')]
SAID = ['many white speech bubbles with text', 'white speech bubbles with text', 'white speech bubbles and big handwritten sound effects drawn over the panels', 'white speech bubbles, white caption boxes and handwritten notes', 'white speech bubbles and small sound effects']


def someone(r, cloth=CLOTH):
    who, hairs, outfits = r.choice(PEOPLE); hair = r.choice(hairs); outfit = r.choice(outfits); drawn, told = [], []
    if hair:
        tone = r.choices(['black', 'light', 'gray-toned'], [45, 35, 20])[0]; drawn.append(hair.format('white' if tone == 'light' and r.random() < .4 else tone))
        told.append(hair.format('black') + ' (it stays black)' if tone == 'black' else hair.format(draw_of(r, (LOCKS if cloth is BRIGHT else HAIR)[tone])))
    for piece in outfit:
        name, _, fixed = piece.partition('=')
        if fixed: drawn.append(name if fixed in ('silver', 'gold') else f'{ {"white": "white", "black": "black"}.get(fixed, "gray") } {name}'); told.append(f'{fixed} {name}')
        else:
            tone = r.choices(['white', 'gray', 'black'], [40, 38, 22])[0]; drawn.append(f'{tone} {name}'); told.append(f'black {name} (stays black)' if tone == 'black' else f'{draw_of(r, cloth[tone])} {name}')
    skin = r.choice(SKIN) if who != 'a robot' else None
    if skin and r.random() < .13: skin = r.choice(DARK); drawn.append('dark skin shaded with gray tones')
    if who == 'a demon with horns' and r.random() < .5: skin = r.choice(['pale gray skin', 'red skin', 'violet skin'])
    return who, f'{who} with {", ".join(drawn)}', f'{who[2:].strip() if who.startswith("a ") else who[3:]}: ' + ', '.join(told + ([skin] if skin else []))


def cast(r, LAY=LAY, cloth=CLOTH):
    """How many panels, laid out how, and who is on the page."""
    n, lay = r.choice(LAY); people = []
    while len(people) < (1 if n == 1 and r.random() < .6 else 2 if r.random() < .75 else 3):
        p = someone(r, cloth)
        if p[0] not in [q[0] for q in people]: people.append(p)
    return n, lay, people


def scene(r, people, n, PLACES=PLACES):
    """Where they are, its colours, what each panel shows, and the things to paint."""
    fields = [p for p in PLACES if p[0] in ('a stadium', 'a gymnasium')]
    place, looks = r.choice(fields if 'player' in people[0][0] and r.random() < .6 else PLACES); look = r.choice(looks); shots, things = [], []
    for i in range(n):
        q = r.random(); p = people[i % len(people)] if i < len(people) else r.choice(people); name = p[1] if i < len(people) else 'the ' + p[0].split(' ', 1)[1]
        if i < len(people) or q < .52: shots.append(f'{r.choice(SHOT)}: {name}, {act(r, p)}' + (', on an empty white background' if r.random() < .3 else ''))
        elif q < .63: shots.append(r.choice(HANDS).format(r.choice(HELD)))
        elif q < .70: shots.append(r.choice(['a crowd of people in the background', 'a group of five people in the same uniform', 'the dark silhouette of a person', 'black background with white speed lines around a face', 'a powerful aura of black flames around a person']))
        elif q < .78 and len(people) > 1: shots.append(f'{r.choice(["two faces side by side", "the characters talking together", "the characters facing each other"])}')
        elif q < .88: t, c = r.choice(THINGS); shots.append(t); things.append(f'{t[2:] if t.startswith("a ") else t}: {r.choice(c)}')
        else: shots.append(f'wide view of {place}')
    return place, look, shots, things

act = lambda r, p: r.choice(SPORT if ('player' in p[0] and r.random() < .6) else FIGHT if (p[0] in ('a knight', 'a swordsman', 'a warrior', 'a ninja', 'a mage', 'a boxer', 'a demon with horns') and r.random() < .5) else DOING)
sheet_of = lambda people, look, things: '. '.join([p[2][0].upper() + p[2][1:] for p in people] + [f'Place: {look}'] + [t[0].upper() + t[1:] for t in things])


lays = lambda k: LAY if k < 10400 else LAY + MORE if k < TODAY else DENSE
ROOMY = 10480                                 # from this story on: rooms of many colours, garments less brown, more greys on faces, clothes and walls
places = lambda k: OLD_PLACES if k < 10400 else PLACES if k < ROOMY else ROOMS if k < TODAY else ROOMS2
LATER = {'white': {**CLOTH['white'], 'beige': 3, 'cream': 4, 'light blue': 9}, 'gray': {**CLOTH['gray'], 'brown': 4, 'tan': 3, 'khaki': 2, 'olive green': 3, 'mustard yellow': 3, 'orange': 3, 'navy blue': 13, 'royal blue': 10, 'gray': 8, 'slate blue': 6}}
MORE_TONES = ['gray screentones on the backgrounds and the clothes', 'gray screentones everywhere, white highlights', 'gray shadows over the faces, dark gray backgrounds']


wear = lambda k: CLOTH if k < ROOMY else LATER if k < TODAY else BRIGHT


def page(k):
    """A page of its own: what is asked for its drawing, then its colours."""
    r = random.Random(k * 7 + 1); n, lay, people = cast(r, lays(k), wear(k)); place, look, shots, things = scene(r, people, n, places(k))
    ink = f'A black and white Japanese manga page, {r.choice(STYLE if k < TODAY else STYLES)}, black ink line art on white paper, {r.choice(TONES if k < ROOMY else TONES + MORE_TONES if k < TODAY else TONED)}{"" if k < 10400 or r.random() < .5 else ", detailed backgrounds"}, monochrome. {lay}, set in {place}. ' + '. Then, '.join(shots) + f'. {r.choice(SAY if k < TODAY else SAID).capitalize()}. White gutters, black panel borders.'
    return ink, sheet_of(people, look, things)


def second(k):
    """Another page of the same story: the same people, elsewhere, doing something else."""
    people = cast(random.Random(k * 7 + 1), lays(k), wear(k))[2]; r = random.Random(k * 7 + 2); n, lay = r.choice(lays(k)); place, look, shots, things = scene(r, people, n, PLACES if k < ROOMY else places(k))
    ink = f'Draw the next page of this manga, with the same characters as in the image: same faces, same hair, same clothes, same drawing style. New panels, new poses. A black and white Japanese manga page, black ink line art on white paper, monochrome. {lay}, set in {place}. ' + '. Then, '.join(shots) + f'. {r.choice(SAY).capitalize()}. White gutters, black panel borders.'
    return ink, sheet_of(people, look, things)


def cover(k):
    """The same people in colour, as on the cover of the volume."""
    people = cast(random.Random(k * 7 + 1), lays(k), wear(k))[2]; r = random.Random(k * 7 + 3); who = people[:1 if r.random() < .6 else 2]; name = ' and '.join('the ' + p[0].split(' ', 1)[1] for p in who); back = r.choice(['a plain white background', 'a plain colored background', 'a colorful abstract background', 'a detailed background: ' + r.choice(r.choice(PLACES if k < ROOMY else places(k))[1])])
    return f'Full-color cover illustration of this manga: one single large picture of {name} from the image, same face, same hair, same clothes, same colors, {r.choice(["bust shot", "half-length shot", "full body", "dynamic pose"])}, {act(r, who[0])}, on {back}. {r.choice(["Professional anime coloring with soft light and shadow", "Cel-shaded anime coloring", "Painted illustration with rich light", "Flat pastel coloring with fine lines"])}. No panels, no speech bubbles, {r.choice(["no text", "no text", "a big colorful title logo at the top"])}.'


if __name__ == '__main__':
    import sys
    for k in range(int(sys.argv[1]) if len(sys.argv) > 1 else 3): a, b = page(k); print(a, '\n   →', b, '\n')
