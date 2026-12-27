"""How real pages are to be painted: each text has its own colours for what nothing tells. python sheets.py <count> > texts.txt"""
import random, sys
def text(k):
    r = random.Random(k * 11 + 5); c = r.choice
    way = c(['Full color version of this manga page, colored by a professional colorist for a color edition', 'Colorize this manga page with natural colors and soft shading under the original lines', 'Color edition of this manga page, colored by a professional colorist with natural, harmonious colors'])
    hair = c(['black hair', 'black and dark brown hair', 'black hair, gray hair for old people', 'black and brown hair', 'black hair'])
    coats = c(['white doctor coats'] * 7 + ['pale blue doctor coats', 'mint green doctor coats'])
    shirts = c(['white', 'light blue', 'pale pink', 'pale yellow', 'light gray', 'mint green', 'lavender', 'light blue']) + ' shirts'
    ties = c(['navy blue', 'burgundy', 'red', 'dark green', 'purple', 'golden yellow', 'gray', 'orange', 'sky blue']) + ' ties'
    tops = c(['red', 'navy blue', 'forest green', 'mustard yellow', 'gray', 'teal', 'purple', 'orange', 'blue', 'burgundy', 'olive green', 'pink', 'light blue', 'turquoise', 'brown', 'beige']) + ' ' + c(['sweaters', 'jackets', 'sweaters and jackets', 'T-shirts', 'suits', 'clothes for the others'])
    pants = c(['gray', 'navy blue', 'dark gray', 'blue denim', 'beige', 'olive green', 'brown', 'blue denim']) + ' pants'
    nurses = c(['white', 'pale pink', 'white', 'pale blue']) + ' nurse uniforms'; theatre = c(['green', 'blue', 'teal', 'light green']) + ' surgical gowns and caps'
    walls = c(['white', 'cream', 'pale green', 'pale blue', 'light gray', 'very pale yellow', 'ivory', 'very light pink', 'light beige', 'white']) + ' walls'
    floors = c(['light gray', 'beige', 'light wooden', 'pale green', 'blue-gray', 'wooden', 'light wooden']) + ' floors'
    things = c(['wooden furniture', 'white furniture', 'light wooden furniture', 'gray steel furniture', 'light blue curtains', 'pale green curtains', 'light blue blankets', 'cream blankets', 'pink blankets', 'green plants'])
    said = [coats, shirts, ties, tops, pants] + ([nurses] if r.random() < .5 else []) + ([theatre] if r.random() < .5 else []); r.shuffle(said); said = said[:r.randint(4, 6)]; rooms = [walls, floors, things]; r.shuffle(rooms); rooms = rooms[:r.randint(2, 3)]
    sky = ', blue sky above the buildings, green trees' if r.random() < .3 else ''
    empty = c(['Every empty background stays plain white.', 'Every empty background stays plain white.', 'Every empty background stays plain white or takes one very pale flat color.', 'The blank white background of a panel stays blank and white.'])
    return f'{way}: natural skin tones on faces, necks and hands, {hair}, {", ".join(said)}, {", ".join(rooms)}{sky}. {empty} Keep all the lines, the grays, the blacks, the panels, the white gutters, the white speech bubbles and all the text exactly as they are. Do not add anything.'
if __name__ == '__main__':
    for k in range(int(sys.argv[1])): print(text(k))
