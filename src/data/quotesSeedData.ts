export const MONTHS_12 = [
  '2025-12',
  '2026-01',
  '2026-02',
  '2026-03',
  '2026-04',
  '2026-05',
  '2026-06',
  '2026-07',
  '2026-08',
  '2026-09',
  '2026-10',
  '2026-11',
];

export interface CategorySeedDef {
  id: string;
  name: string;
  description: string;
  alertThresholdPct: number;
  sortOrder: number;
}

// 10 exact user categories in exact order
export const CATEGORY_SEEDS: CategorySeedDef[] = [
  { id: 'cat_01', name: 'Proteínas', description: 'Carnes, aves, embutidos, frutos do mar e ovos', alertThresholdPct: 5.5, sortOrder: 1 },
  { id: 'cat_02', name: 'Queijos', description: 'Queijos fatiados, cremosos e especiais', alertThresholdPct: 5.0, sortOrder: 2 },
  { id: 'cat_03', name: 'Estoque Seco', description: 'Farináceos, grãos, temperos, lácteos UHT e insumos secos', alertThresholdPct: 4.5, sortOrder: 3 },
  { id: 'cat_04', name: 'Hortifruti', description: 'Folhas, legumes, ervas e frutas frescas', alertThresholdPct: 8.0, sortOrder: 4 },
  { id: 'cat_05', name: 'Doces', description: 'Chocolates, cremes doces, biscoitos e recheios', alertThresholdPct: 6.0, sortOrder: 5 },
  { id: 'cat_06', name: 'Embalagem', description: 'Caixinhas, copos, sacos, lacres e embalagens operacionais', alertThresholdPct: 5.0, sortOrder: 6 },
  { id: 'cat_07', name: 'Outros Congelados e Resfriados', description: 'Frutas congeladas, margarinas e sorvetes', alertThresholdPct: 5.5, sortOrder: 7 },
  { id: 'cat_08', name: 'Molhos', description: 'Molhos prontos e bases culinárias', alertThresholdPct: 5.0, sortOrder: 8 },
  { id: 'cat_09', name: 'Basicos Delivery', description: 'Itens padrão de expedição e kit viagem delivery', alertThresholdPct: 5.0, sortOrder: 9 },
  { id: 'cat_10', name: 'Polpas e Açaí', description: 'Polpas de frutas naturais e base de açaí com guaraná', alertThresholdPct: 6.0, sortOrder: 10 },
];

// Complete exact list of 114 official ingredients provided by the user
// Tuple: [category, name, baseCost (null if blank), unit, annualDriftPct, lastMonthJumpPct]
export const RAW_OFFICIAL_CATALOG: Array<[string, string, number | null, string, number, number]> = [
  // Proteínas (10)
  ['Proteínas', 'Frango desfiado', 22.9, 'kg', 11.4, 2.8],
  ['Proteínas', 'Bacon', 39.97, 'kg', 14.2, 4.1],
  ['Proteínas', 'Carne moida', 54.9, 'kg', 19.6, 6.8],
  ['Proteínas', 'Presunto', 17.4, 'kg', 6.5, 1.4],
  ['Proteínas', 'Peito de Peru', 35.48, 'kg', 9.8, 2.2],
  ['Proteínas', 'Calabresa', 19.44, 'kg', 8.2, 1.9],
  ['Proteínas', 'Atum lata', 60.56, 'kg', 16.5, 3.6],
  ['Proteínas', 'Carne Seca', 54.99, 'kg', 21.3, 7.2],
  ['Proteínas', 'Recheio Camarão', 60.0, 'kg', 15.8, 4.5],
  ['Proteínas', 'Ovos in Natura (und)', 0.5, 'un', 12.0, 4.2],

  // Queijos (9)
  ['Queijos', 'Mucarela', 33.9, 'kg', 12.8, 3.9],
  ['Queijos', 'Catupiry Bag', 27.96, 'kg', 10.6, 2.5],
  ['Queijos', 'Catupiry Bisnaga', 30.31, 'kg', 11.2, 2.9],
  ['Queijos', 'Provolone', 43.8, 'kg', 13.4, 3.2],
  ['Queijos', 'Gorgonzola', 49.9, 'kg', 16.9, 6.1],
  ['Queijos', 'Minas', 30.9, 'kg', 9.5, 2.1],
  ['Queijos', 'Parmesão', 35.9, 'kg', 14.1, 3.8],
  ['Queijos', 'Creme de Queijos', 33.08, 'kg', 10.2, 2.4],
  ['Queijos', 'Queijo Cheddar Cremoso', 32.16, 'kg', 8.9, 1.8],

  // Estoque Seco (35)
  ['Estoque Seco', 'Mistura Ovo e Leite em pó', 66.0, 'kg', 13.5, 3.1],
  ['Estoque Seco', 'Leite em pó', 21.15, 'kg', 11.0, 2.6],
  ['Estoque Seco', 'Ovo em pó', 78.3, 'kg', 17.4, 5.4],
  ['Estoque Seco', 'Farinha de Trigo', 4.98, 'kg', 7.8, 1.9],
  ['Estoque Seco', 'Açucar', 4.99, 'kg', -2.4, -0.8],
  ['Estoque Seco', 'Sal', 2.89, 'kg', 3.5, 0.7],
  ['Estoque Seco', 'Creme de Leite', 14.5, 'kg', 9.2, 2.3],
  ['Estoque Seco', 'Azeite 500 ml', 36.9, 'un', 22.8, 6.2],
  ['Estoque Seco', 'Palmito 500 gr', 57.78, 'kg', 10.4, 2.1],
  ['Estoque Seco', 'Azeitona', 27.5, 'kg', 12.1, 2.8],
  ['Estoque Seco', 'Orégano 200 gr', 7.15, 'un', 6.0, 1.1],
  ['Estoque Seco', 'Passas', 29.6, 'kg', 8.7, 1.6],
  ['Estoque Seco', 'Caldo Knor 114gr - 12 tabletes', 9.9, 'un', 5.4, 1.2],
  ['Estoque Seco', 'Curry em Pó', 21.9, 'kg', 7.2, 1.5],
  ['Estoque Seco', 'Milho', 2.97, 'kg', 4.8, 0.9],
  ['Estoque Seco', 'Mostarda 3kg', 5.26, 'kg', 6.3, 1.4],
  ['Estoque Seco', 'Mel 250 ml', 51.96, 'L', 11.8, 2.7],
  ['Estoque Seco', 'Leite Condensado caixinha', 15.16, 'kg', 10.5, 2.4],
  ['Estoque Seco', 'Goma Tapioca', 9.98, 'kg', 9.6, 2.1],
  ['Estoque Seco', 'Batata chips', 25.0, 'kg', 8.4, 1.9],
  ['Estoque Seco', 'Maionese', 10.53, 'kg', 7.9, 1.6],
  ['Estoque Seco', 'Castanha', 37.8, 'kg', 13.0, 3.0],
  ['Estoque Seco', 'Crocante', 40.0, 'kg', 10.8, 2.2],
  ['Estoque Seco', 'Mix de Castanhas', null, 'kg', 0, 0],
  ['Estoque Seco', 'Cha Mate 500 gr', 103.49, 'kg', 14.6, 3.3],
  ['Estoque Seco', 'Agua Potavel ml', 0.04, 'ml', 2.5, 0.0],
  ['Estoque Seco', 'Arroz Branco', 6.64, 'kg', 8.1, 1.5],
  ['Estoque Seco', 'Alho', 26.67, 'kg', 15.2, 4.1],
  ['Estoque Seco', 'Fecula de batata', 39.9, 'kg', 9.4, 2.0],
  ['Estoque Seco', 'Leite integral', 3.325, 'L', 8.8, 2.2],
  ['Estoque Seco', 'Margarina', 5.8, 'kg', 7.5, 1.7],
  ['Estoque Seco', 'Batata Chips', 50.0, 'kg', 9.1, 2.0],
  ['Estoque Seco', 'Farinha Panko', 25.99, 'kg', 10.2, 2.3],
  ['Estoque Seco', 'Extrato de Tomate 300 gr', 10.0, 'un', 7.4, 1.8],
  ['Estoque Seco', 'Capsula de Café', null, 'un', 0, 0],

  // Hortifruti (14)
  ['Hortifruti', 'Alface Americana', 22.0, 'kg', 12.6, 4.8],
  ['Hortifruti', 'Alface Crespa', 21.9, 'kg', 11.4, 3.9],
  ['Hortifruti', 'Rucula', 3.3, 'un', 7.5, 2.1],
  ['Hortifruti', 'Tomate', 8.63, 'kg', 18.4, 9.6],
  ['Hortifruti', 'Cebola', 6.44, 'kg', -4.2, -1.5],
  ['Hortifruti', 'Manjericão', 2.7, 'un', 6.2, 1.4],
  ['Hortifruti', 'Laranja', 4.35, 'kg', 14.9, 4.2],
  ['Hortifruti', 'Morango', 26.11, 'kg', 16.3, 6.4],
  ['Hortifruti', 'Banana', 7.83, 'kg', 8.7, 2.0],
  ['Hortifruti', 'Cenoura', 6.9, 'kg', 5.6, 1.3],
  ['Hortifruti', 'Salsa', 3.5, 'un', 4.5, 1.1],
  ['Hortifruti', 'Abacaxi', 10.0, 'un', 9.8, 2.5],
  ['Hortifruti', 'Alho poró', 10.0, 'un', 8.2, 1.9],
  ['Hortifruti', 'Gengibre', 10.0, 'kg', 10.5, 2.8],

  // Doces (8)
  ['Doces', 'Doce de Leite', 16.8, 'kg', 9.4, 2.2],
  ['Doces', 'Brigadeiro Branco', 39.25, 'kg', 11.8, 2.9],
  ['Doces', 'Chocolate em Barra', 89.9, 'kg', 27.4, 8.9],
  ['Doces', 'Biscoito Maisena', 3.3, 'un', 5.2, 1.1],
  ['Doces', 'Coco Ralado', 17.9, 'kg', 10.1, 2.4],
  ['Doces', 'Nutella', 56.3, 'kg', 19.2, 6.7],
  ['Doces', 'Galak', 65.0, 'kg', 21.5, 7.1],
  ['Doces', 'Goiabada', 14.5, 'kg', 7.6, 1.6],

  // Embalagem (17)
  ['Embalagem', 'Caixinha delivery', 1.1, 'un', 6.8, 1.5],
  ['Embalagem', 'Lamina delivery', 0.17, 'un', 4.9, 1.0],
  ['Embalagem', 'Copo 300', 0.2, 'un', 5.2, 1.2],
  ['Embalagem', 'Copo 500', 0.25, 'un', 5.8, 1.4],
  ['Embalagem', 'Canudo', 0.19, 'un', 4.1, 0.8],
  ['Embalagem', 'Guardanapo', 0.12, 'un', 3.8, 0.9],
  ['Embalagem', 'Saco Viagem', 0.69, 'un', 6.4, 1.5],
  ['Embalagem', 'Talher Descartavel', 0.4, 'un', 5.0, 1.1],
  ['Embalagem', 'Saco Talher', 0.08, 'un', 3.2, 0.5],
  ['Embalagem', 'Lâmina Bandeja', 0.07, 'un', 3.5, 0.6],
  ['Embalagem', 'Lacre Viagem', 0.05, 'un', 2.8, 0.4],
  ['Embalagem', 'Pote com tampa p/ manteiga', 0.25, 'un', 4.6, 1.0],
  ['Embalagem', 'Embalagem salada inteira', null, 'un', 0, 0],
  ['Embalagem', 'Embalagem meia salada', null, 'un', 0, 0],
  ['Embalagem', 'Embalagem Tapioca', 0.4, 'un', 5.5, 1.3],
  ['Embalagem', 'Embalagem Crepe na Mão', 0.4, 'un', 5.5, 1.3],
  ['Embalagem', 'Embalagem Wrap', null, 'un', 0, 0],

  // Outros Congelados e Resfriados (3)
  ['Outros Congelados e Resfriados', 'Morango Congelado', 12.0, 'kg', 12.4, 3.2],
  ['Outros Congelados e Resfriados', 'Margarina 500 gr', 3.99, 'un', 7.1, 1.6],
  ['Outros Congelados e Resfriados', 'Sorvete Pote', 18.15, 'un', 10.8, 2.5],

  // Molhos (3)
  ['Molhos', 'Molho Branco', 20.96, 'kg', 9.7, 2.3],
  ['Molhos', 'Molho Tomate', 11.59, 'kg', 11.2, 3.1],
  ['Molhos', 'Molho Caesar', 24.6, 'kg', 10.4, 2.6],

  // Basicos Delivery (12)
  ['Basicos Delivery', 'Saco Viagem', 0.47, 'un', 5.6, 1.2],
  ['Basicos Delivery', 'Guardanapo', 0.07, 'un', 3.4, 0.6],
  ['Basicos Delivery', 'Caixinha Viagem', 1.15, 'un', 6.9, 1.6],
  ['Basicos Delivery', 'Embalagem Meia Salada', 1.12, 'un', 6.2, 1.4],
  ['Basicos Delivery', 'Embalagem Salada Inteira', 0.56, 'un', 5.8, 1.3],
  ['Basicos Delivery', 'Lacre Viagem', 0.05, 'un', 2.5, 0.4],
  ['Basicos Delivery', 'Pote Manteiga', 0.26, 'un', 4.5, 0.9],
  ['Basicos Delivery', 'Garrafinha suco 500 ml', 0.87, 'un', 7.1, 1.8],
  ['Basicos Delivery', 'Garrafinha suco 300 ml', 0.8, 'un', 6.6, 1.5],
  ['Basicos Delivery', 'Copinho 50ml', 0.22, 'un', 4.2, 0.8],
  ['Basicos Delivery', 'Garfo/faca Descartável', 0.4, 'un', 5.1, 1.1],
  ['Basicos Delivery', 'Total Kit Básico de Viagem', 1.74, 'un', 6.1, 1.4],

  // Polpas e Açaí (3)
  ['Polpas e Açaí', 'Polpa Maracujá', 32.0, 'kg', 14.5, 3.8],
  ['Polpas e Açaí', 'Polpa Manga', 15.0, 'kg', 9.2, 2.1],
  ['Polpas e Açaí', 'Açaí com guaraná', 150.0, 'kg', 18.6, 6.9],
];

export function buildHistoricalSeries(
  finalBaseCost: number,
  annualDriftPct: number,
  lastMonthJumpPct: number,
  idx: number,
): Record<string, number> {
  const decimals =
    Math.abs(finalBaseCost * 100 - Math.round(finalBaseCost * 100)) > 1e-6 || finalBaseCost < 1
      ? 4
      : 2;
  const roundVal = (n: number) => Math.max(0.01, Number(n.toFixed(decimals)));

  const startPrice = finalBaseCost / (1 + annualDriftPct / 100);
  const prevMonthPrice = finalBaseCost / (1 + lastMonthJumpPct / 100);
  const map: Record<string, number> = {};

  for (let m = 0; m < MONTHS_12.length; m++) {
    const ym = MONTHS_12[m];
    if (m === MONTHS_12.length - 1) {
      map[ym] = finalBaseCost;
    } else if (m === MONTHS_12.length - 2) {
      map[ym] = roundVal(prevMonthPrice);
    } else {
      const progress = m / 10;
      const seasonalWave = Math.sin((m + idx) * 0.9) * 0.012;
      const interpolated = startPrice + (prevMonthPrice - startPrice) * progress;
      map[ym] = roundVal(interpolated * (1 + seasonalWave));
    }
  }
  return map;
}

export interface RecipeSeedDef {
  id: string;
  name: string;
  category: string;
  yieldPortions: number;
  prepMinutes: number;
  laborOverhead: number;
  items: Array<[string, string, number, number]>; // category, name, qty (por 1 unidade), loss%
}

// Fichas técnicas unitárias (rendimento = 1 unidade) para puxar o custo automático por item
export const RECIPE_SEEDS: RecipeSeedDef[] = [
  {
    id: 'rec_01',
    name: 'Crepe Frango com Catupiry',
    category: 'Crepes Mega Salgados',
    yieldPortions: 1,
    prepMinutes: 6,
    laborOverhead: 1.8,
    items: [
      ['Proteínas', 'Frango desfiado', 0.11, 4],
      ['Queijos', 'Catupiry Bag', 0.065, 2],
      ['Queijos', 'Mucarela', 0.04, 2],
      ['Estoque Seco', 'Farinha de Trigo', 0.055, 1],
      ['Estoque Seco', 'Leite integral', 0.09, 0],
      ['Proteínas', 'Ovos in Natura (und)', 0.6, 0],
      ['Hortifruti', 'Tomate', 0.035, 8],
    ],
  },
  {
    id: 'rec_02',
    name: 'Tapioca Carne Seca com Catupiry e Cebola',
    category: 'Tapiocas',
    yieldPortions: 1,
    prepMinutes: 5,
    laborOverhead: 1.6,
    items: [
      ['Proteínas', 'Carne Seca', 0.095, 5],
      ['Queijos', 'Catupiry Bag', 0.055, 2],
      ['Estoque Seco', 'Goma Tapioca', 0.13, 3],
      ['Hortifruti', 'Cebola', 0.025, 12],
      ['Hortifruti', 'Salsa', 0.05, 5],
    ],
  },
  {
    id: 'rec_03',
    name: 'Crepe Mega Nutella',
    category: 'Crepes Mega Doces',
    yieldPortions: 1,
    prepMinutes: 5,
    laborOverhead: 1.4,
    items: [
      ['Doces', 'Nutella', 0.075, 2],
      ['Hortifruti', 'Morango', 0.085, 10],
      ['Estoque Seco', 'Farinha de Trigo', 0.05, 1],
      ['Estoque Seco', 'Leite integral', 0.08, 0],
      ['Estoque Seco', 'Açucar', 0.015, 0],
      ['Proteínas', 'Ovos in Natura (und)', 0.5, 0],
    ],
  },
  {
    id: 'rec_04',
    name: 'Salada Inteira Caesar',
    category: 'Saladas',
    yieldPortions: 1,
    prepMinutes: 5,
    laborOverhead: 1.5,
    items: [
      ['Hortifruti', 'Alface Americana', 0.11, 12],
      ['Proteínas', 'Frango desfiado', 0.105, 4],
      ['Molhos', 'Molho Caesar', 0.06, 2],
      ['Queijos', 'Parmesão', 0.025, 2],
      ['Estoque Seco', 'Batata chips', 0.03, 2],
    ],
  },
  {
    id: 'rec_05',
    name: 'Wrap Peru, Minas e Rúcula',
    category: 'Wraps',
    yieldPortions: 1,
    prepMinutes: 5,
    laborOverhead: 1.5,
    items: [
      ['Proteínas', 'Peito de Peru', 0.09, 3],
      ['Queijos', 'Minas', 0.055, 2],
      ['Queijos', 'Creme de Queijos', 0.04, 2],
      ['Hortifruti', 'Rucula', 0.08, 10],
      ['Hortifruti', 'Tomate', 0.04, 8],
      ['Estoque Seco', 'Farinha de Trigo', 0.06, 1],
    ],
  },
];

export const TRANSACTION_SEEDS: Array<[string, string, string, number, number, string]> = [
  ['2026-09-10', 'Proteínas', 'Frango desfiado', 40, 22.1, 'Reposição semanal frango desfiado'],
  ['2026-09-18', 'Queijos', 'Mucarela', 35, 32.5, 'Compra mensal mussarela'],
  ['2026-10-04', 'Doces', 'Nutella', 18, 52.8, 'Lote baldes Nutella'],
  ['2026-10-12', 'Estoque Seco', 'Goma Tapioca', 60, 9.6, 'Abastecimento tapioca'],
  ['2026-10-19', 'Hortifruti', 'Morango', 25, 24.5, 'Compra CEAGESP morango fresco'],
  ['2026-10-26', 'Basicos Delivery', 'Total Kit Básico de Viagem', 500, 1.71, 'Lote kit viagem delivery'],
  ['2026-11-03', 'Proteínas', 'Carne Seca', 20, 54.99, 'Reajuste carne seca novembro'],
  ['2026-11-07', 'Doces', 'Chocolate em Barra', 15, 89.9, 'Alta cacau chocolate em barra'],
  ['2026-11-11', 'Polpas e Açaí', 'Açaí com guaraná', 12, 150.0, 'Lote mensal açaí com guaraná'],
  ['2026-11-15', 'Queijos', 'Gorgonzola', 10, 49.9, 'Reposição queijos especiais'],
];
