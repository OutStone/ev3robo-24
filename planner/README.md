# Spinner planner v2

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

## Fyzika dílků (v2)

- Záložka **Simulace** projede celou trasu (varianty z náhledu) a spočítá, kam se dílky posunou: tření o podložku, mustr uprostřed, packy L na čepu s pružinou a pevným hrotem. Výpočet běží na pozadí, celá jízda trvá asi 1 s.
- Ukáže body podle pravidel a odchylku každého cílového místa na mustru. Pod mapou je přehrávač, jde posouvat v čase.
- Dílky jsou obarvené podle zvoleného rozložení (A až D) a otočené podle 16 čísel v záložce Blok.
- Fyzika, mustr a tvar packy jsou z `planner/static/sim/domino_sim.js`. Kalibrace (stupně na úhel a cm, vůle, posun čepu) je ta z planneru.

## Co je co

- Bod v trase = cílové stupně motorů (rotor, rameno A, rameno D). Poloha v cm se z nich počítá přes kalibraci.
- Formát logu: `{'xy': [rotor, A, D], 't': 'R'|'A'|'D', 'c': 'komentář', 'v': 'fast'}`. `xy` vždy obsahuje cílové hodnoty **všech** motorů, i těch, které se v daném příkazu nehýbou. `R` = jen rotor, `A` = jen ramena, `D` = vše najednou. U `D` může být `v` i seznam `[rotor, A, D]`. Starší formát (`xy` jen měněných motorů) jde pořád načíst.
- Pohyb **Najednou** = příkaz `D`. **Otočit, pak rameno** = `R` a potom `A`. **Křivka** se rozseká na krátké `D` příkazy.
- `D` je plynulý: motor s nejdelším pohybem jede svou rychlostí, ostatní se zpomalí tak, aby všechny dojely najednou (stejně jako `_2D` v `main.py`). Platí pro mapu, časy, fyzikální simulaci i jízdu robota naživo.
- Modrá čára je skutečná dráha čepu U ramene A, zelená je rameno D. Simulace počítá se zrychlením i s vůlí rotoru.
- Export přepíše jen zvolenou proměnnou v souboru. Předchozí verze jde do `planner/backups/`.
