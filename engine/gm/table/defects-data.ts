// The defect tables of things made in haste: what may be wrong with one, by the d20. The GM's alone: this module lives in
// the GM's layer and never reaches a player's page. A table's name is the one a library item's `defects` names. One table
// of our own stands here as a sample: write the tables of your rules beside it.

export interface DefectRow {
  /** Its number on the d20. */
  n: number;
  name: string;
  /** When it shows and what it does, Russian, ready to show. */
  text: string;
  /** ◆: it comes from cursed energy, and only the maker's technique mends it. */
  cursed: boolean;
}

export interface DefectTable { name: string; letter: string; rows: readonly DefectRow[] }

export const DEFECT_TABLES: readonly DefectTable[] = [
  {
    name: 'Общая',
    letter: 'О',
    rows: [
      { n: 1, name: 'Чужие отпечатки', text: 'Сразу. На вещи видны следы пальцев создателя: по ним его легко узнать.', cursed: false },
      { n: 2, name: 'Не тот вес', text: 'Сразу. Вещь вдвое тяжелее, чем должна быть. Нести её неудобно.', cursed: false },
      { n: 3, name: 'Скрип', text: 'При каждом использовании вещь громко скрипит: подкрасться с ней не выйдет.', cursed: false },
      { n: 4, name: 'Плохая хватка', text: 'Сразу. Рукоять или ручка скользит: первое использование в бою идёт с помехой.', cursed: false },
      { n: 5, name: 'Странный цвет', text: 'Сразу. Вещь выглядит как детский рисунок самой себя. Скрыть её среди обычных нельзя.', cursed: false },
      { n: 6, name: 'Лишняя деталь', text: 'Сразу. Что-то торчит и цепляется. Достать вещь стоит дополнительного действия.', cursed: false },
      { n: 7, name: 'Холод', text: 'Сразу. Вещь ледяная: держать её голой рукой дольше минуты больно.', cursed: true },
      { n: 8, name: 'Хрупкость', text: 'При первом сильном ударе. У вещи вдвое меньше хитов.', cursed: false },
      { n: 9, name: 'Запах гари', text: 'Сразу. Резкий запах выдаёт владельца за тридцать футов.', cursed: false },
      { n: 10, name: 'Тугой ход', text: 'При первом использовании. Всё, что должно открываться или двигаться, открывается со второй попытки.', cursed: false },
      { n: 11, name: 'Заклинило', text: 'При первом использовании. Вещь не работает, пока на неё не потратят действие.', cursed: false },
      { n: 12, name: 'Острые края', text: 'При первом использовании. Тот, кто держит вещь, получает 1 урон.', cursed: false },
      { n: 13, name: 'Срок', text: 'Через минуту. Вещь трескается и служит ещё раунд.', cursed: true },
      { n: 14, name: 'Обратная сторона', text: 'При первом использовании. Вещь действует не на цель, а на ближайшее к ней существо.', cursed: true },
      { n: 15, name: 'Гул', text: 'Сразу. Вещь гудит, и любой, кто чувствует магию, знает, где она.', cursed: true },
      { n: 16, name: 'Развалилась', text: 'При первом использовании. Вещь срабатывает один раз и распадается на части.', cursed: false },
      { n: 17, name: 'Отдача', text: 'При первом использовании. Владельца отбрасывает на пять футов.', cursed: false },
      { n: 18, name: 'Зов', text: 'Сразу. Вещь тянет к создателю: выпущенная из рук, она ползёт в его сторону.', cursed: true },
      { n: 19, name: 'Вспышка', text: 'При первом использовании. Яркий свет слепит всех в десяти футах до конца их хода.', cursed: true },
      { n: 20, name: 'Взрыв', text: 'При первом использовании. Вещь взрывается в руках: 2к6 урона владельцу, от вещи ничего не остаётся.', cursed: true },
    ],
  },
];
