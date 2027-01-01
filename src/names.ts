// Names issued to anonymous players: "Brave Fox 4821", "Смелый Енот 4821".
// The same shape as the names of the TGB server, so a person sees no difference.

/** (masculine, feminine) */
const RUSSIAN_ADJECTIVES: [string, string][] = [
  ["Смелый", "Смелая"], ["Весёлый", "Весёлая"], ["Хитрый", "Хитрая"], ["Быстрый", "Быстрая"], ["Добрый", "Добрая"],
  ["Тихий", "Тихая"], ["Ловкий", "Ловкая"], ["Мудрый", "Мудрая"], ["Бодрый", "Бодрая"], ["Яркий", "Яркая"],
  ["Шустрый", "Шустрая"], ["Сонный", "Сонная"], ["Гордый", "Гордая"], ["Забавный", "Забавная"], ["Отважный", "Отважная"],
  ["Мягкий", "Мягкая"], ["Солнечный", "Солнечная"], ["Снежный", "Снежная"], ["Лунный", "Лунная"], ["Звёздный", "Звёздная"],
];

/** (name, feminine?) */
const RUSSIAN_ANIMALS: [string, boolean][] = [
  ["Енот", false], ["Лис", false], ["Барсук", false], ["Ёж", false], ["Тигр", false], ["Медведь", false],
  ["Заяц", false], ["Пингвин", false], ["Сокол", false], ["Дельфин", false], ["Хомяк", false], ["Кот", false],
  ["Сова", true], ["Лиса", true], ["Белка", true], ["Панда", true], ["Выдра", true], ["Черепаха", true],
  ["Рысь", true], ["Утка", true], ["Лама", true], ["Зебра", true], ["Пчела", true], ["Ворона", true],
];

const ENGLISH_ADJECTIVES = [
  "Brave", "Happy", "Sly", "Swift", "Kind", "Quiet", "Nimble", "Wise", "Bright", "Sleepy",
  "Proud", "Funny", "Bold", "Gentle", "Sunny", "Snowy", "Lunar", "Stellar", "Lucky", "Calm",
];

const ENGLISH_ANIMALS = [
  "Raccoon", "Fox", "Badger", "Hedgehog", "Tiger", "Bear", "Hare", "Penguin", "Falcon",
  "Dolphin", "Hamster", "Cat", "Owl", "Squirrel", "Panda", "Otter", "Turtle", "Lynx", "Duck",
  "Llama", "Zebra", "Bee", "Crow", "Koala",
];

/** `"ru"`, `"ru-RU"` and the like give Russian names, any other language English ones. */
export function isRussian(language: string | undefined): boolean {
  return (language ?? "").toLowerCase().startsWith("ru");
}

/** A random name for an anonymous player. `random` is for tests (a number in [0, 1)). */
export function issuedName(language?: string, random: () => number = Math.random): string {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const number = String(Math.floor(random() * 10_000)).padStart(4, "0");
  if (isRussian(language)) {
    const [masculine, feminine] = pick(RUSSIAN_ADJECTIVES);
    const [animal, isFeminine] = pick(RUSSIAN_ANIMALS);
    return `${isFeminine ? feminine : masculine} ${animal} ${number}`;
  }
  return `${pick(ENGLISH_ADJECTIVES)} ${pick(ENGLISH_ANIMALS)} ${number}`;
}
