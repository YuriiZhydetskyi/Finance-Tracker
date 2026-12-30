# Card format

One JSON object per product. Leave out or set to `null` whatever the source does not state.

```json
{
  "name": "Leibniz Butterkeks 200 г",
  "brand": "Leibniz",
  "barcode": "4006381333931",
  "category": "Солодке",
  "product_family_id": "cookies",
  "product_variant_id": null,
  "is_organic": false,
  "package_size": 200,
  "package_unit": "g",
  "package_count": null,
  "serving_size": null,
  "nutrition_basis": "per_100_g",
  "energy_kj": 1848,
  "energy_kcal": 439,
  "fat_g": 12,
  "saturated_fat_g": 7.4,
  "carbohydrate_g": 72,
  "sugars_g": 22,
  "fibre_g": 3,
  "protein_g": 8.5,
  "salt_g": 1.1,
  "nutri_score": null,
  "allergens": ["gluten", "milk"],
  "allergen_traces": ["nuts"],
  "ingredients_text": "WEIZENMEHL, Zucker, BUTTER 12 %, Salz",
  "product_url": "https://www.example.com/produkt/butterkeks",
  "notes": null,
  "review_notes": [],
  "attributes": { "Країна походження": "Deutschland" }
}
```

(An invented example: copy none of its values.)

- `name`: brand, product, flavour or variety, size. The unit in Ukrainian: г, кг, мл, л, шт.
- `brand`: the trade mark, own brands of a shop included. `null` if there is none.
- `barcode`: 8, 12, 13 or 14 digits. A number that starts with 2 is a weighing code of the shop:
  `barcode` and `package_size` are `null` then, and the card is identified by its name. Never
  complete or repair a digit with the check digit.
- `category`, `product_family_id`, `product_variant_id`: from `ft reference --out <file>`, exactly.
  A variant only together with its own family.
- `package_size` and `package_unit` (`pcs`, `g`, `kg`, `ml`, `l`) together. `4 x 125 g` is size 500,
  unit `g`, `package_count` 4.
- **Nutrition only per 100 g or 100 ml**, with `nutrition_basis` `per_100_g` or `per_100_ml`. If only
  values per portion are given, leave all of them `null` and say so in `notes`. Never convert.
  `<0,5 g` is 0.5.
- `ingredients_text`: complete, in the language of the source, one line, percentages kept.
- `allergens` (contained) and `allergen_traces` (may contain): only `gluten`, `crustaceans`, `eggs`,
  `fish`, `peanuts`, `soybeans`, `milk`, `nuts`, `celery`, `mustard`, `sesame`, `sulphites`, `lupin`,
  `molluscs`. Only what the source declares, do not derive them from the ingredients.
- `nutri_score`: the letter printed on the package, fully visible. Never calculated.
- `is_organic`: `true` with an organic seal, `false` for an ordinary food, otherwise `null`.
- `review_notes`: up to 10 short Ukrainian sentences, each one thing a person should check. Empty when
  there is nothing to check.
- `attributes`: other printed facts, up to 15 pairs. Usual names: Сорт, Калібр, Клас, Країна
  походження, Виробник, Умови зберігання, Сертифікація. Values as printed.
- `notes`: only what is printed and has no other place.

A card that exists already is completed, never overwritten: a value on the card stays.
