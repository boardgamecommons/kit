// A sample so this template type-checks; bgc init overwrites it with the cards from cards.csv.
export const GAME_ID = "my-game";
export const GAME_NAME = "My Game";
export const CARDS: { id: string; image: string; fields: Record<string, string> }[] = [
  {
    "id": "card-01",
    "image": "assets/card-01.webp",
    "fields": {
      "id": "card-01",
      "name": "Ember Spark",
      "suit": "Ember",
      "value": "1",
      "text": "A small start",
      "image": "card-01.webp"
    }
  },
  {
    "id": "card-02",
    "image": "assets/card-02.webp",
    "fields": {
      "id": "card-02",
      "name": "Ember Torch",
      "suit": "Ember",
      "value": "2",
      "text": "Warm and steady",
      "image": "card-02.webp"
    }
  },
  {
    "id": "card-03",
    "image": "assets/card-03.webp",
    "fields": {
      "id": "card-03",
      "name": "Ember Blaze",
      "suit": "Ember",
      "value": "3",
      "text": "Bright and bold",
      "image": "card-03.webp"
    }
  },
  {
    "id": "card-04",
    "image": "assets/card-04.webp",
    "fields": {
      "id": "card-04",
      "name": "Ember Phoenix",
      "suit": "Ember",
      "value": "5",
      "text": "Rises again",
      "image": "card-04.webp"
    }
  },
  {
    "id": "card-05",
    "image": "assets/card-05.webp",
    "fields": {
      "id": "card-05",
      "name": "Tide Ripple",
      "suit": "Tide",
      "value": "1",
      "text": "A small start",
      "image": "card-05.webp"
    }
  },
  {
    "id": "card-06",
    "image": "assets/card-06.webp",
    "fields": {
      "id": "card-06",
      "name": "Tide Wave",
      "suit": "Tide",
      "value": "2",
      "text": "Rolls in",
      "image": "card-06.webp"
    }
  },
  {
    "id": "card-07",
    "image": "assets/card-07.webp",
    "fields": {
      "id": "card-07",
      "name": "Tide Surge",
      "suit": "Tide",
      "value": "3",
      "text": "Pulls hard",
      "image": "card-07.webp"
    }
  },
  {
    "id": "card-08",
    "image": "assets/card-08.webp",
    "fields": {
      "id": "card-08",
      "name": "Tide Kraken",
      "suit": "Tide",
      "value": "5",
      "text": "Deep and strong",
      "image": "card-08.webp"
    }
  },
  {
    "id": "card-09",
    "image": "assets/card-09.webp",
    "fields": {
      "id": "card-09",
      "name": "Gale Breeze",
      "suit": "Gale",
      "value": "1",
      "text": "A small start",
      "image": "card-09.webp"
    }
  },
  {
    "id": "card-10",
    "image": "assets/card-10.webp",
    "fields": {
      "id": "card-10",
      "name": "Gale Gust",
      "suit": "Gale",
      "value": "2",
      "text": "Sudden and sharp",
      "image": "card-10.webp"
    }
  },
  {
    "id": "card-11",
    "image": "assets/card-11.webp",
    "fields": {
      "id": "card-11",
      "name": "Gale Squall",
      "suit": "Gale",
      "value": "3",
      "text": "Wild weather",
      "image": "card-11.webp"
    }
  },
  {
    "id": "card-12",
    "image": "assets/card-12.webp",
    "fields": {
      "id": "card-12",
      "name": "Gale Storm",
      "suit": "Gale",
      "value": "5",
      "text": "The big one",
      "image": "card-12.webp"
    }
  }
];
