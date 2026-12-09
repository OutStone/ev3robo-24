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

## Mapy A–D, dělení trasy a start

- **Mapa** (nahoře vedle názvu projektu): A–D. Nastaví rozložení dílků v simulaci a soubory: trasa do `MAPA_X_log.py`, bloky do `MAPA_X_blocks.py`.
- Na kostce `run_blocks.py` nejdřív nabídne mapy, které na kostce jsou (šipky, střed = OK), pak výběr otočených dílků. Starý `Blocks_log.py` jde vybrat pořád.
- **Rozdělit na bloky**: vyber bod a stiskni **B** (nebo Blok → Rozdělit). Kroky za bodem jdou do nového bloku, v místě rozdělení vznikne navazovací bod, na který dojedou všechny varianty (standard, otočený A/D, oba).
- **Načíst bloky zpět**: Log → Načíst log z repa → soubor `MAPA_X_blocks.py` / `Blocks_log.py`, proměnná `BLOCKS` → Nahradit. Načtou se bloky i s variantou otočený A, takže jde upravovat i to, co nahrál někdo jiný.
- Seznam kroků ukazuje celou trasu, obarvenou podle bloků; mapa má stejné barvy. **Shift+klik** na blok (v seznamu bloků i kroků) = v mapě jen vybrané bloky, klik bez Shiftu = vše.
- **Bod 0 = start** (nulová poloha motorů). Nástroj **Start** (S) nebo tažení čtverečku 0: klikni, kde na startu stojí čep ramene. Nastaví směr ramene a vysunutí v Kalibraci, Shift = jen směr.
- **Vysunutí zvlášť** (T): tažení bodu a šipky ↑↓ mění jen vysunutí jednoho ramene (1 = A, 2 = D), úhel rotoru zůstává. Hodí se pro variantu s otočeným dílkem.
- **Delete** bez vybraného bodu smaže navazovací bod bloku; smazáním posledního kroku bloku zmizí i jeho navazovací bod.

- **Prohodit / zkopírovat varianty** (Blok → Varianty): „Prohodit standard ⇄ otočený A“, „Standard → otočený A“, „Otočený A → standard“. Kopíruje celé kroky. Otočený D (prohozená ramena) a oba otočené (D jako A) se dál dopočítají samy.
- **Ramena A ⇄ D**: tlačítka „… ramena A ⇄ D“ zkopírují variantu s prohozenými rameny (A pojede to, co jelo D, rotor stejný), nebo prohodí ramena přímo v té variantě. Body připnuté k mapě se přepnou na druhé rameno, křivky se rozsekají na krátké kroky.
- **Jednobarevný dílek** (Blok → Varianty): u dvojice vyber, který dílek je jednobarevný. Jeho otočení nevadí, takže jede vždy kratší varianta (podle času), třeba rovnou „oba otočené“ místo jednoho. Planner to předpočítá do exportu (`'mono'`, `'use'` v `BLOCKS`), kostka jen přepíše variantu.

## Samostatné mapy A–D a ukládání

- Přepínač **Mapa** nahoře přepne na celý samostatný projekt: trasa, bloky, kalibrace, start i výběr. Nová prázdná mapa převezme kalibraci z předchozí, a kdyby v repu už byl `MAPA_X_blocks.py` nebo `MAPA_X_log.py`, načtou se.
- Každá mapa se **ukládá sama** (po 1,5 s) do `planner/maps/MAPA_X.json`. Ten soubor jde do gitu, takže se mapy posílají commitem. Každý edituje jen svou mapu, tak nevznikají konflikty. Export do `MAPA_X_blocks.py` pro kostku je pořád zvlášť tlačítkem.
- **Zálohy**: před přepsáním se stará verze zkopíruje do `planner/backups/maps/` (nejvýš jedna za 5 minut, při přepnutí mapy vždy, drží se posledních 60 na mapu). Do gitu se nenosí, jsou jen u tebe.
- **Po obnovení stránky** zůstane stejná mapa, vybraný bod, blok a varianta, zobrazené bloky, záložka a přiblížení. Tohle je jen v prohlížeči (každý má svůj výběr), v souboru mapy není.
- **Git pull**: když se `MAPA_X.json` změní na disku (třeba po pullu), planner ho po návratu do okna načte znovu. Kdyby ses mezitím editoval, zeptá se, kterou verzi nechat, a druhou uloží do záloh.
- **Kopírovat do mapy…** (tlačítko nahoře): zkopíruje celou trasu této mapy (bloky, kalibraci, start) do jiné mapy, volba **přesunout** navíc tuhle mapu vyprázdní (smaže `MAPA_X.json`). Přepsaný obsah se předtím zazálohuje. Hodí se, když se pracovalo omylem na špatné mapě.
- **Čárkovaná ramena**: rameno bodu pod myší se ukáže čárkovaně, při tažení bodu i předchozí bod. Volba **ramena ve všech bodech** (nad mapou) je ukáže všude. Hodí se k navazování.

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
