// The words a sync code is made of: DATA ONLY, so a teacher can review the list without touching logic.
//
// Exactly 512 (2^9) words, so every random 9 bits picks one with no bias. Sync codes use four of
// them plus two digits: 512^4 x 100 is about 6 x 10^12 codes (the server accepts 3 to 5 words).
//
// House rules for every word:
//  - An ordinary, friendly, concrete word a young child knows or will meet soon (foods, animals,
//    things, places, cheerful describing words), 3 to 8 letters, lowercase a-z only.
//  - Kid-safe: nothing unkind, scary, rude or easy to tease, and no brand names. When in doubt, leave it out.
//  - Hard to mix up: no two words are one letter apart, and none is just another word plus a few
//    letters (so no "plum" next to "plums" or "plump"), so one mistyped or misheard word is not another word.
//  - No homophones of other words in the list, and nothing that is also a note name.
// tests/sync-code.test.ts checks the shape, the count, the uniqueness and the near-duplicates.
export const SYNC_WORDS: readonly string[] = [
  'adobe', 'alder', 'almond', 'alpaca', 'amber', 'anchor', 'ankle', 'anthem', 'apple', 'apricot', 'apron',
  'arrow', 'aspen', 'atlas', 'autumn', 'avocado', 'axle', 'badger', 'bagel', 'balcony', 'ball', 'balloon',
  'bamboo', 'banana', 'banjo', 'barley', 'barn', 'basil', 'basket', 'beach', 'beacon', 'bead', 'beaver',
  'bee', 'belt', 'berry', 'bike', 'bird', 'biscuit', 'bison', 'blanket', 'blossom', 'blue', 'boat', 'bobcat',
  'bone', 'bonnet', 'book', 'bookcase', 'bottle', 'box', 'branch', 'brave', 'breeze', 'brick', 'bridge',
  'bright', 'broom', 'brush', 'bubble', 'bucket', 'bugle', 'bunny', 'butter', 'button', 'cabin', 'cactus',
  'cake', 'calm', 'camel', 'camera', 'candle', 'candy', 'canoe', 'canyon', 'cardinal', 'carpet', 'carrot',
  'cashew', 'castle', 'cat', 'cedar', 'celery', 'cello', 'chair', 'chalk', 'cherry', 'chess', 'chestnut',
  'chick', 'chime', 'chimney', 'circle', 'clam', 'clarinet', 'clever', 'cliff', 'clock', 'cloud', 'clove',
  'coast', 'comet', 'compass', 'cookie', 'copper', 'coral', 'corn', 'cotton', 'cow', 'cozy', 'crane',
  'crayon', 'crescent', 'crown', 'cuckoo', 'cumin', 'cup', 'cupcake', 'curious', 'curtain', 'daisy', 'daring',
  'daydream', 'deer', 'denim', 'desert', 'dew', 'dewdrop', 'diamond', 'dill', 'dinner', 'dish', 'dock', 'dog',
  'dolphin', 'donkey', 'door', 'doorbell', 'dove', 'drawer', 'dreamy', 'drum', 'dumpling', 'dune', 'eager',
  'eagle', 'earth', 'easel', 'echo', 'eclipse', 'egg', 'elbow', 'elm', 'emblem', 'emerald', 'engine', 'fable',
  'fancy', 'farm', 'fast', 'fawn', 'feather', 'fence', 'fennel', 'fern', 'field', 'fig', 'fire', 'firefly',
  'fireside', 'flag', 'flame', 'flamingo', 'flapjack', 'flight', 'foal', 'forest', 'fork', 'fresh',
  'friendly', 'frog', 'frost', 'frosting', 'fudge', 'galaxy', 'garden', 'garlic', 'gate', 'gazebo', 'gecko',
  'gem', 'gentle', 'giant', 'gingham', 'giraffe', 'glacier', 'glad', 'glimmer', 'glossy', 'golden',
  'goldfish', 'goose', 'gopher', 'graceful', 'grand', 'grape', 'grass', 'green', 'grove', 'guava', 'guitar',
  'gumdrop', 'hamster', 'happy', 'harbor', 'hare', 'harvest', 'hayloft', 'hazel', 'hazelnut', 'heart',
  'hedge', 'heron', 'hilltop', 'hippo', 'hive', 'honey', 'honeybee', 'hoop', 'horizon', 'hotel', 'hut',
  'iceberg', 'igloo', 'inch', 'iris', 'island', 'ivory', 'ivy', 'jacket', 'jade', 'jar', 'jelly', 'jewel',
  'jigsaw', 'journey', 'joyful', 'juice', 'jungle', 'kale', 'kayak', 'kazoo', 'keen', 'kettle', 'key', 'kind',
  'kingdom', 'kite', 'kitten', 'koala', 'ladder', 'lagoon', 'lamb', 'lantern', 'lark', 'laurel', 'lavender',
  'leaf', 'leek', 'lemon', 'lemonade', 'lily', 'lime', 'lion', 'lively', 'lizard', 'llama', 'lollipop',
  'lotus', 'lucky', 'lullaby', 'lunch', 'lute', 'lychee', 'lyre', 'magnet', 'mandolin', 'mango', 'maple',
  'marble', 'marsh', 'marvel', 'meadow', 'mellow', 'melon', 'mermaid', 'meteor', 'mighty', 'mint', 'mirror',
  'moon', 'moonbeam', 'mooncake', 'mosaic', 'moss', 'mouse', 'muffin', 'mule', 'mushroom', 'nectar', 'nest',
  'nickel', 'nimble', 'noodle', 'north', 'notebook', 'nutmeg', 'oak', 'oasis', 'oatmeal', 'oboe', 'ocarina',
  'ocean', 'olive', 'onion', 'orange', 'orbit', 'orchard', 'orchid', 'origami', 'otter', 'oval', 'owl',
  'paddle', 'pancake', 'panda', 'papaya', 'paper', 'parade', 'pasta', 'peacock', 'peanut', 'pear', 'pebble',
  'pelican', 'pencil', 'penguin', 'piano', 'picnic', 'pie', 'pigeon', 'pillow', 'pinecone', 'pinwheel',
  'pioneer', 'pizza', 'planet', 'plantain', 'plum', 'pocket', 'polite', 'pollen', 'pond', 'popcorn', 'poppy',
  'porridge', 'pretty', 'pretzel', 'proud', 'puffer', 'pumpkin', 'puzzle', 'quail', 'quartz', 'quick',
  'quiet', 'quince', 'quiver', 'rabbit', 'raccoon', 'radish', 'raft', 'rainbow', 'raincoat', 'raisin',
  'recorder', 'reed', 'rhubarb', 'ribbon', 'ripple', 'river', 'robin', 'rooftop', 'rope', 'rosemary', 'rosy',
  'ruby', 'sail', 'sailboat', 'salmon', 'sand', 'sapphire', 'scarf', 'scooter', 'seahorse', 'seal',
  'seashell', 'sesame', 'shamrock', 'shell', 'shiny', 'shore', 'silky', 'silver', 'skate', 'skipper',
  'skylark', 'smart', 'smooth', 'snappy', 'snow', 'snowman', 'soft', 'sorbet', 'sparkler', 'sparkly',
  'sparrow', 'speedy', 'spinach', 'spoon', 'spruce', 'squash', 'squirrel', 'stairway', 'star', 'stardust',
  'starfish', 'steady', 'stone', 'stork', 'straw', 'sturdy', 'sugar', 'summer', 'sunbeam', 'sundae',
  'sunrise', 'sunset', 'sunshine', 'swan', 'swift', 'tadpole', 'teacup', 'teapot', 'teddy', 'tent', 'thimble',
  'thistle', 'thrush', 'thyme', 'tiger', 'tiptoe', 'toad', 'toasty', 'tomato', 'tortoise', 'towel', 'toybox',
  'tractor', 'train', 'treasure', 'tree', 'triangle', 'tricycle', 'trumpet', 'trusty', 'tunnel', 'turnip',
  'turtle', 'tuxedo', 'ukulele', 'umbrella', 'valley', 'velvet', 'vineyard', 'violet', 'violin', 'voyage',
  'waffle', 'wagon', 'wallaby', 'walnut', 'walrus', 'water', 'wavy', 'whale', 'wheat', 'whisker', 'windmill',
  'window', 'windy', 'wise', 'wishbone', 'witty', 'wonder', 'wool', 'yam', 'yogurt', 'zebra', 'zesty',
  'zipper', 'zucchini',
];
