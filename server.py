# Spinner planner

Nadstavba na plánování trasy ramen. Existující kód robota nemění, jen čte `constants_code.py` a zapisuje log do `Main_Log.py` (nebo jiného souboru).

## Spuštění

```
python planner/server.py
```

Otevře se prohlížeč na http://localhost:8026. Stačí Python 3.8+, žádné knihovny ani internet, takže to jede i na soutěži.

## Robot naživo

1. Nahraj repo na kostku a spusť `planner_live.py` místo `main.py`. Kostka pípne a ukáže „PLANNER LIVE“.
2. Kostka musí být spojená s počítačem stejně jako pro VS Code (Bluetooth nebo USB). V planneru otevři záložku **Robot** a klikni na **Připojit**. Adresa se najde sama: nejdřív přes `ev3dev.local` jako ve VS Code, jinak projde sítě počítače (pár sekund).
3. Robot postav do startu a klikni na **Robot je ve startu, vynulovat motory**.

Když se notebook na 1,5 s odmlčí, robot sám zastaví. Klávesa Esc nebo tlačítko STOP zastaví hned.

## Ovládání

| | |
|---|---|
| P / V | přidat bod / vybírat a táhnout |
| 1 / 2 | klik a tažení míří ramenem A / D |
| šipky | rotor ←→, rameno ↑↓ (Shift 5×, Alt po 1 stupni) |
| Enter | robot jede na vybraný bod |
| Esc | STOP |
| Ctrl+Z / Ctrl+Y | zpět / znovu |
| Ctrl+S | uložit projekt (planner/projects) |
| kolečko, pravé tlačítko | zoom, posun mapy |

## Bloky a otočené dílky

- Trasa se skládá z bloků. Jeden blok = jedna protější dvojice (dílek pro rameno A + protější pro D, např. R4 + L1). Tlačítko **Vytvořit bloky pro všech 8 dvojic** je v záložce Blok.
- Každý blok končí na **navazovacím bodu** (kosočtverec v mapě). Všechny varianty na něj dojedou, takže bloky jdou libovolně skládat. A i D v něm musí být stejně.
- Kreslí se dvě varianty: **standard** a **otočený A**. **Otočený D** = otočený A s prohozenými rameny, **oba** = rameno D zopakuje pohyb ramene A. Obě dopočítá planner.
- Náhled celé trasy pro konkrétní otočené dílky: v záložce Blok zadej 16 čísel ve stejném pořadí, jaké vypíše výběr na kostce.
- Na kostku: **Log → Uložit → Bloky pro kostku** zapíše `Blocks_log.py`. Na kostce spusť `run_blocks.py`: vybereš otočené dílky, postavíš robota do startu, stisknutím středu se jede.

## Co je co

- Bod v trase = cílové stupně motorů (rotor, rameno A, rameno D). Poloha v cm se z nich počítá přes kalibraci.
- Pohyb **Najednou** = příkaz `D`. **Otočit, pak rameno** = `R` a potom `A`. **Křivka** se rozseká na krátké `D` příkazy.
- Modrá čára je skutečná dráha čepu U ramene A (motory jedou každý svou rychlostí, takže to nejsou rovné čáry), zelená je rameno D. Simulace počítá i s vůlí rotoru.
- Export přepíše jen zvolenou proměnnou v souboru. Předchozí verze jde do `planner/backups/`.
