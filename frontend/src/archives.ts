// Keep the explanation and the expected model/source pair together. A saved
// result must still match this pair before we can show today's explanation.
const era = {
  product: 'era5-msk-v1',
  source: 'ERA5 · Open-Meteo',
  href: 'https://open-meteo.com/',
  grid: '0,25° × 0,25°',
}
const power = {
  product: 'power-ag-utc-v1',
  source: 'NASA POWER',
  href: 'https://power.larc.nasa.gov/',
  grid: '0,5° × 0,625°',
}
type Archive = {
  model: string
  weather: typeof era
  rule?: { summary: string; method: string }
}
export const archives = new Map<string, Archive>([
  ['potato', { model: 'C5-P', weather: era }],
  ['apple', { model: 'O4', weather: power }],
  [
    'cucumber',
    {
      model: 'Neufeld',
      weather: era,
      rule: {
        summary: 'Погодный сигнал по температуре и длительности увлажнения листьев.',
        method:
          'В основе правила — лабораторные опыты с огурцом. Длительность увлажнения листьев оцениваем приблизительно по влажности воздуха и осадкам. Датчиков на растениях нет.',
      },
    },
  ],
  [
    'onion',
    {
      model: 'DOWNCAST',
      weather: era,
      rule: {
        summary: 'Погодные условия для образования спор возбудителя.',
        method:
          'Берём только часть модели DOWNCAST, которая оценивает условия для образования спор по температуре, влажности и осадкам. Наличие спор и заражение лука по погоде установить нельзя.',
      },
    },
  ],
  [
    'strawberry',
    {
      model: 'Bulger',
      weather: era,
      rule: {
        summary: 'Погодный сигнал важен только во время цветения. Сроки цветения на участке неизвестны.',
        method:
          'Проверяем, подходила ли погода для развития серой гнили, если в это время на растениях были цветки. Увлажнение цветков оцениваем приблизительно по влажности воздуха и осадкам.',
      },
    },
  ],
  [
    'tomato',
    {
      model: 'Hutton',
      weather: era,
      rule: {
        summary: 'Погодное правило Хаттона для картофеля применили к томату.',
        method:
          'Правило проверяет температуру и влажность воздуха за два дня подряд. Его разработали для фитофтороза картофеля. Применение к томату пока экспериментальное.',
      },
    },
  ],
])
