# Jak změnit měřítko planneru

Měřítko = převod mezi **stupni motorů** (to, co je v logu a co robot opravdu dělá) a **polohou na mapě** (cm). Planner ukládá každý bod jen ve stupních motorů a polohu na mapě z nich počítá přes kalibraci.

> **Důležité:** změna měřítka nemění žádná čísla v logu. Body zůstanou na stejných stupních motorů, jen se na mapě nakreslí jinde. Pokud se tedy trasa po změně „posune“, robot pojede pořád stejně – posunula se jen kresba (která teď snad lépe odpovídá skutečnosti).

## Co které číslo znamená

Vše je v záložce **Kalibrace** (pravý panel).

| Pole v planneru | Klíč v kódu | Význam | Výchozí hodnota |
|---|---|---|---|
| Stupně motoru na 360° | `rotM` | kolik stupňů musí otočit motor rotoru, aby se ramena otočila o celou otáčku | 20800 |
| kladný rotor točí proti směru hodinek | `rotDir` | směr otáčení (zaškrtnuto = −1) | zaškrtnuto |
| Směr ramene A na startu | `th0` | kam míří rameno A při rotoru 0 (°, 0 = nahoru, po směru hodin) | 134,4 |
| Stupně motoru na 1 cm | `armM` | kolik stupňů motoru ramene = vysunutí o 1 cm | 22,727 (= 500/22) |
| záporné rameno = ven | `armDir` | směr ramene (zaškrtnuto = −1) | nezaškrtnuto |
| Čep U od osy při rameni 0 | `R0` | vzdálenost čepu od středu otáčení, když je rameno na 0 (cm) | 68,8 |
| Čep U bokem od osy ramene | `off` | boční posun čepu (cm) | 5,8 |
| Osa rotoru na hřišti: x / y | `px`, `py` | kde na mapě je osa robota (cm) | 64 / 86 (střed hřiště) |
| Rameno min / max | `aMin`, `aMax` | dosah ramene ve stupních | −1291 / 618 |

Planner počítá polohu takto:

```
směr ramene  = th0 + rotDir · (rotor − vůle) · 360 / rotM      (°)
vzdálenost   = R0  + armDir · rameno / armM                     (cm)
```

Takže **měřítko rotoru** určuje `rotM` a **měřítko ramene** určují `armM` a `R0`.

## Způsob 1: ručně přepsat čísla (nejrychlejší)

1. Spusť planner (`python planner/server.py`) a otevři záložku **Kalibrace**.
2. Přepiš pole **Stupně motoru na 360°** a/nebo **Stupně motoru na 1 cm**. Mapa se překreslí hned.
3. Když se trasa otočila nebo posunula špatným směrem, zkontroluj zaškrtávátka se směrem a pole **Směr ramene A na startu**.
4. Ulož projekt (**Ctrl+S**). Kalibrace se ukládá **do projektu** (`planner/projects/<název>.json`), ne do kódu.

Zpět jde vrátit přes **Ctrl+Z**, tlačítko **Vrátit změřené hodnoty** nastaví výchozí hodnoty z kódu.

### Jak hodnoty změřit na robotu

- **Rotor (`rotM`):** v záložce Robot (nebo v `manual_drive.py`) otoč rotorem o známý počet stupňů motoru, třeba 5200, a změř, o kolik stupňů se otočila ramena. Pak `rotM = 5200 · 360 / naměřený_úhel`. Měř po jedné straně (vždy stejným směrem), ať do toho nevstupuje vůle.
- **Rameno (`armM`):** vysuň rameno o známý počet stupňů, třeba 500, a změř posun čepu v cm. Pak `armM = 500 / naměřené_cm`.
- **`R0`:** dej rameno na 0 a změř vzdálenost čepu U od osy otáčení.

## Způsob 2: nechat planner kalibraci dopočítat

Hodí se, když víš, kde robot opravdu stál (např. čep přesně u dílku), ale nechceš měřit úhly.

1. V mapě vyber bod trasy, kde robot stál přesně u nějakého dílku (nebo připoj robota a najeď s ním k dílku).
2. V záložce **Kalibrace** vyber v rozbalovacím seznamu ten dílek a klikni na **vybraný bod** (případně **poloha robota**). Přiřazuje se rameno, které je zrovna aktivní (klávesy 1 / 2).
3. Opakuj aspoň pro **2 různé dílky** – čím víc a čím dál od sebe, tím lépe.
4. Zaškrtni **dopočítat i stupně ramene na cm** (pozor: body musí mít rozdílné vysunutí ramene, aspoň o 100°, jinak se převod ramene nechá být). Pro 3 a více bodů můžeš zaškrtnout i **dopočítat i střed otáčení**.
5. Klikni na **Dopočítat kalibraci**. Planner napíše průměrnou odchylku; nad ~4 cm je nejspíš nějaký bod přiřazený ke špatnému dílku.
6. Ulož projekt (**Ctrl+S**).

Pozor: automatika **nedopočítá `rotM`** (stupně rotoru na otáčku) – ten zadej ručně podle Způsobu 1. Dopočítá směr na startu, směry otáčení, `R0`, případně `armM` a střed.

## Způsob 3: změnit výchozí hodnoty v kódu

Když chceš, aby nové měřítko měly všechny **nové** projekty a tlačítko **Vrátit změřené hodnoty**, uprav funkci `defaultCalib()` v [`planner/static/app.js`](static/app.js) (kousek od začátku souboru):

```js
function defaultCalib() {
  return { px: FIELD.w / 2, py: FIELD.h / 2, th0: 134.4, rotDir: -1, rotM: 20800, R0: 68.8, armDir: 1,
           armM: +(500 / 22).toFixed(3), off: 5.8, backlash: 9, slack0: 1, aMin: -1291, aMax: 618,
           acc: 2000, over: CONST.safety_delay };
}
```

Například pro rameno, které ujede 24 cm na 500°, změň `armM: +(500 / 24).toFixed(3)`. Pak v prohlížeči obnov stránku (F5); server není třeba restartovat.

**Už uložené projekty si drží svou vlastní kalibraci** – změna v kódu se jich netýká. U nich buď klikni na **Vrátit změřené hodnoty** (načte nové výchozí hodnoty), nebo čísla přepiš ručně.

## Na co si dát pozor

- `rot_m` a `arm_m` v `constants_code.py` planner na kreslení mapy **nepoužívá**. Server je sice načítá, ale mapa jede jen podle kalibrace popsané výše. (Navíc `rot_m = 10400` v `constants_code.py` odpovídá půl otáčce, kdežto planner chce stupně na celou otáčku, tedy 20800.)
- Po změně měřítka zkontroluj, že body trasy pořád sedí na dílcích. Stupně v logu se nemění, takže pokud robot jezdil dobře předtím, jezdí dobře i teď – měnila se jen kresba.
- Rameno min/max (`aMin`, `aMax`) jsou ve stupních motoru, takže se při změně `armM` samy nepřepočítají.
