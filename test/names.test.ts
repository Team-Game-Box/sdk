import { test } from "node:test";
import assert from "node:assert/strict";
import { issuedName } from "../src/names.ts";

test("English names are Adjective Animal NNNN", () => {
  for (let i = 0; i < 200; i++) assert.match(issuedName("en-US"), /^[A-Z][a-z]+ [A-Z][a-z]+ \d{4}$/);
  assert.match(issuedName(undefined), /^[A-Z][a-z]+ [A-Z][a-z]+ \d{4}$/);
});

test("Russian names are Russian and the adjective agrees with the animal", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 400; i++) {
    const name = issuedName("ru");
    assert.match(name, /^[А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+ \d{4}$/);
    const [adjective, animal] = name.split(" ");
    seen.add(`${adjective.endsWith("ая") ? "f" : "m"}:${animal}`);
    const feminineAnimal = ["Сова", "Лиса", "Белка", "Панда", "Выдра", "Черепаха", "Рысь", "Утка", "Лама", "Зебра", "Пчела", "Ворона"].includes(animal);
    assert.equal(adjective.endsWith("ая"), feminineAnimal, name);
    assert.ok(Array.from(name).length <= 30, "fits a player name");
  }
  assert.ok(seen.size > 10, "the names differ");
});

test("the number has four digits even when it is small", () => {
  assert.match(issuedName("en", () => 0), /^Brave Raccoon 0000$/);
  assert.match(issuedName("ru", () => 0.99999), / 9999$/);
});
