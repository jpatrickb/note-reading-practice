// The words a sync code is made of: DATA ONLY, so a teacher can review the list without touching logic.
//
// Exactly 512 (2^9) words, so every random 9 bits picks one with no bias. Sync codes use four of
// them plus two digits: 512^4 x 100 is about 6 x 10^12 codes (the server accepts 3 to 5 words).
//
// House rules for every word:
//  - An ordinary, friendly, concrete word a young child knows or will meet soon (foods, animals,
//    things, places, cheerful describing words), 3 to 8 letters, lowercase a-z only.
//  - Kid-safe: nothing unkind, scary, rude or easy to tease, and no brand names. When in doubt, leave it out.
//  - Hard to mix up: no two words are one letter apart, and none starts another word (no "fire" next to "firefly"), so one mistyped or misheard word is not another word.
//  - No word that sounds like another English word (no "deer" or "pear"); tests/sync-code.test.ts holds the denylist.
// tests/sync-code.test.ts checks the shape, the count, the uniqueness and the near-duplicates.
export const SYNC_WORDS: readonly string[] = [
  'acrobat', 'adobe', 'alder', 'almond', 'alpaca', 'amber', 'anchor', 'ankle', 'anthem', 'apple', 'apricot',
  'apron', 'aquarium', 'arrow', 'artist', 'aspen', 'atlas', 'autumn', 'avenue', 'avocado', 'axle', 'badger',
  'bagel', 'bakery', 'balcony', 'balloon', 'bamboo', 'banana', 'banjo', 'barley', 'barn', 'basil', 'basket',
  'beacon', 'bead', 'beaver', 'belt', 'bike', 'bird', 'biscotti', 'biscuit', 'bison', 'blanket', 'blossom',
  'bluebird', 'boat', 'bobcat', 'bonbon', 'bone', 'bonnet', 'bookcase', 'bottle', 'bouquet', 'bowtie', 'box',
  'branch', 'brave', 'breeze', 'brick', 'bridge', 'bright', 'brioche', 'broom', 'brownie', 'brush', 'bubble',
  'bucket', 'bugle', 'bungalow', 'bunny', 'bushel', 'butter', 'button', 'cabbage', 'cabin', 'caboose',
  'cactus', 'cake', 'calm', 'camel', 'camera', 'candle', 'candy', 'canoe', 'canyon', 'cardinal', 'carnival',
  'carousel', 'carpet', 'carrot', 'cashew', 'cashmere', 'castle', 'cat', 'cedar', 'celery', 'cello', 'chair',
  'chalk', 'cheddar', 'cheerio', 'cherry', 'chess', 'chestnut', 'chick', 'chime', 'chimney', 'chowder',
  'circle', 'clam', 'clarinet', 'clever', 'cliff', 'clock', 'cloud', 'clove', 'coast', 'cobbler', 'comet',
  'compass', 'compote', 'cookie', 'copper', 'coral', 'corn', 'cotton', 'cow', 'cozy', 'crane', 'crayfish',
  'crayon', 'crescent', 'crouton', 'crown', 'cruller', 'cuckoo', 'cucumber', 'cumin', 'cupboard', 'cupcake',
  'curious', 'curtain', 'custard', 'daisy', 'daring', 'daydream', 'denim', 'desert', 'dewdrop', 'diamond',
  'dill', 'dinner', 'dish', 'dock', 'dog', 'dolphin', 'donkey', 'doorbell', 'dove', 'drawer', 'dreamy',
  'drum', 'dumpling', 'dune', 'eager', 'eagle', 'earth', 'easel', 'echo', 'eclipse', 'egg', 'elbow', 'elm',
  'emblem', 'emerald', 'engine', 'fable', 'fancy', 'farm', 'fast', 'fawn', 'feather', 'fence', 'fennel',
  'fern', 'field', 'fig', 'firefly', 'fireside', 'flag', 'flame', 'flamingo', 'flapjack', 'flight', 'foal',
  'forest', 'fork', 'fresh', 'friendly', 'frog', 'frosting', 'fudge', 'galaxy', 'garden', 'garlic', 'gate',
  'gazebo', 'gecko', 'gem', 'gentle', 'giant', 'gingham', 'giraffe', 'glacier', 'glad', 'glimmer', 'glossy',
  'golden', 'goldfish', 'goose', 'gopher', 'graceful', 'grand', 'grape', 'grass', 'green', 'grove', 'guava',
  'guitar', 'gumdrop', 'hamster', 'happy', 'harbor', 'harvest', 'hayloft', 'hazelnut', 'heart', 'hedge',
  'heron', 'hilltop', 'hippo', 'hive', 'honeybee', 'hoop', 'horizon', 'hotel', 'hut', 'iceberg', 'igloo',
  'inch', 'iris', 'island', 'ivory', 'ivy', 'jacket', 'jade', 'jar', 'jelly', 'jewel', 'jigsaw', 'journey',
  'joyful', 'juice', 'jungle', 'kale', 'kayak', 'kazoo', 'keen', 'kettle', 'kind', 'kingdom', 'kite',
  'kitten', 'koala', 'ladder', 'lagoon', 'lamb', 'lantern', 'lark', 'laurel', 'lavender', 'leaf', 'lemonade',
  'lily', 'lime', 'lion', 'lively', 'lizard', 'llama', 'lollipop', 'lotus', 'lucky', 'lullaby', 'lunch',
  'lute', 'lychee', 'magnet', 'mandolin', 'mango', 'maple', 'marble', 'marsh', 'marvel', 'meadow', 'mellow',
  'melon', 'mermaid', 'meteor', 'mighty', 'mint', 'mirror', 'moonbeam', 'mooncake', 'mosaic', 'moss', 'mouse',
  'muffin', 'mule', 'mushroom', 'nectar', 'nest', 'nickel', 'nimble', 'noodle', 'north', 'notebook', 'nutmeg',
  'oak', 'oasis', 'oatmeal', 'oboe', 'ocarina', 'ocean', 'olive', 'onion', 'orange', 'orbit', 'orchard',
  'orchid', 'origami', 'otter', 'oval', 'owl', 'paddle', 'pancake', 'panda', 'papaya', 'paper', 'parade',
  'pasta', 'peacock', 'peanut', 'pebble', 'pelican', 'pencil', 'penguin', 'piano', 'picnic', 'pie', 'pigeon',
  'pillow', 'pinecone', 'pinwheel', 'pioneer', 'pizza', 'planet', 'plantain', 'pocket', 'polite', 'pollen',
  'pond', 'popcorn', 'poppy', 'porridge', 'pretty', 'pretzel', 'proud', 'puffer', 'pumpkin', 'puzzle',
  'quail', 'quartz', 'quick', 'quiet', 'quince', 'quiver', 'rabbit', 'raccoon', 'radish', 'raft', 'rainbow',
  'raincoat', 'raisin', 'recorder', 'rhubarb', 'ribbon', 'ripple', 'river', 'robin', 'rooftop', 'rope',
  'rosemary', 'rosy', 'ruby', 'sailboat', 'salmon', 'sand', 'sapphire', 'scarf', 'scooter', 'seahorse',
  'seal', 'seashell', 'sesame', 'shamrock', 'shell', 'shiny', 'shore', 'silky', 'silver', 'skate', 'skipper',
  'skylark', 'smart', 'smooth', 'snappy', 'snowman', 'soft', 'sorbet', 'sparkler', 'sparkly', 'sparrow',
  'speedy', 'spinach', 'spoon', 'spruce', 'squash', 'squirrel', 'stairway', 'stardust', 'starfish', 'steady',
  'stone', 'stork', 'straw', 'sturdy', 'sugar', 'summer', 'sunbeam', 'sunrise', 'sunset', 'sunshine', 'swan',
  'swift', 'tadpole', 'teacup', 'teapot', 'teddy', 'tent', 'thimble', 'thistle', 'thrush', 'tiger', 'tiptoe',
  'toasty', 'tomato', 'tortoise', 'towel', 'toybox', 'tractor', 'train', 'treasure', 'tree', 'triangle',
  'tricycle', 'trumpet', 'trusty', 'tunnel', 'turnip', 'turtle', 'tuxedo', 'ukulele', 'umbrella', 'valley',
  'velvet', 'vineyard', 'violet', 'violin', 'voyage', 'waffle', 'wagon', 'wallaby', 'walnut', 'walrus',
  'water', 'wavy', 'wheat', 'whisker', 'windmill', 'window', 'windy', 'wise', 'wishbone', 'witty', 'wonder',
  'wool', 'yam', 'yogurt', 'zebra', 'zesty', 'zipper', 'zucchini',
];
