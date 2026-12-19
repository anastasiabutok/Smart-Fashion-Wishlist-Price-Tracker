// Sample data for the public demo. Brands, products and prices are made up; nothing here comes from a
// real wishlist. The shops are real names so that the delivery rules (public/delivery.js) apply.
export { shopHome, CODES } from './shops.js';
export const REAL = false;

// photo: [Unsplash photo id, photographer] (Unsplash licence: free to use; credited on the page).
// src: [shop, price today, { was: [[days ago, price]…], usual, stock }].
export const PRODUCTS = [
  { brand: 'Maison Lune', name: 'Juniper Tote', color: 'brown', photo: ['1624687943971-e86af76d57de', '?0'], sizes: 'One Size', target: 6500, watched: true,
    src: [['Zalando', 6990, { was: [[40, 8990], [21, 8490], [8, 7990], [1, 6990]], usual: 8990 }]] },
  { brand: 'Maison Lune', name: 'Leather bag Juniper', color: 'brown', photo: ['1774702535771-eec0c74d6cb9', '?2'], src: [['Answear', 7290, { was: [[30, 8290], [10, 7290]] }]] },
  { brand: 'Nordvik', name: 'Alma Top Handle Bag', color: 'black', photo: ['1713425886650-69ed8aa1b7c9', 'muneebmalhotra'], watched: true, src: [['Zalando', 4290, { was: [[35, 4290], [14, 4590], [5, 4290]] }]] },
  { brand: 'Nordvik', name: 'Saga Canvas Bag', color: 'sage', photo: ['1732963947955-858ad7d5e540', '?1'], src: [['Answear', 3490, { was: [[28, 4990], [9, 4490], [1, 3490]], usual: 4990, stock: 'last_piece' }]] },
  { brand: 'Casa Olmo', name: 'Osier Basket Bag', color: 'natural', photo: ['1674591409662-55f4f2c55fff', 'gabshka'], src: [['Zalando', 5200, { was: [[30, 5200]], stock: 'sold_out' }]] },
  { brand: 'Rue Verte', name: 'Colette Flap Bag', color: 'teal', photo: ['1594223274512-ad4803739b7c', 'dreamcatchlight'], src: [['Shopbop', 3870, { was: [[26, 5160], [7, 3870]], usual: 5160 }]] },
  { brand: 'Nordvik', name: 'Runa Card Holder', color: 'brown', photo: ['1627123424574-724758594e93', 'ethanethan'], src: [['Zalando', 990, { was: [[30, 1190], [12, 990]] }]] },
  { brand: 'Casa Olmo', name: 'Pia Button Wallet', color: 'brown', photo: ['1614330316074-769a15d75d01', 'emkal'], src: [['Answear', 1890, { was: [[20, 1890]] }]] },
  { brand: 'Maison Lune', name: 'Orbit Braided Belt', color: 'brown', photo: ['1711443982852-b3df5c563448', 'saeedkarimistudio'], sizes: 'M', src: [['Zalando', 2290, { was: [[33, 2990], [15, 2690], [2, 2290]], usual: 2990 }]] },
  { brand: 'Maison Lune', name: 'Orbit belt', color: 'brown', photo: ['1711443982852-b3df5c563448', 'saeedkarimistudio'], sizes: 'M', src: [['Answear', 2490, { was: [[18, 2490]] }]] },
  { brand: 'Rue Verte', name: 'Nina City Bag', color: 'silver', photo: ['1713425887986-0c2b9b3ae7da', 'muneebmalhotra'], src: [['Shopbop', 1980, { was: [[24, 1980]] }]] },
  { brand: 'Fjell & Co', name: 'Harbor Boots', color: 'black', photo: ['1521161235081-1f79d1d08236', 'izzyfisch_'], sizes: '38', target: 4000, src: [['Zalando', 3890, { was: [[42, 5490], [20, 4990], [6, 4290], [0, 3890]], usual: 5490 }]] },
  { brand: 'Fjell & Co', name: 'Dune Loafers', color: 'beige', photo: ['1559334417-01b38aec66bd', 'apostolosv'], sizes: '38', src: [['Answear', 2990, { was: [[25, 2990]], stock: 'last_piece' }]] },
  { brand: 'Casa Olmo', name: 'Mira Pointed Heels', color: 'nude', photo: ['1621996659490-3275b4d0d951', 'kierinsightarchives'], sizes: '38', watched: true, src: [['Shopbop', 4730, { was: [[30, 6300], [11, 5500], [1, 4730]], usual: 6300 }]] },
  { brand: 'Nordvik', name: 'Court Sneakers', color: 'white', photo: ['1727060167812-a53ac9b802d4', 'tony1218'], sizes: '38', src: [['Zalando', 2190, { was: [[30, 2490], [16, 2190]] }]] },
  { brand: 'Aster', name: 'Wren Long Coat', color: 'khaki', photo: ['1700748910236-3b744b8dacad', 'melbinjacob'], sizes: 'S', target: 5000, src: [['Zalando', 5990, { was: [[38, 8990], [19, 7490], [8, 7490], [2, 5990]], usual: 8990 }]] },
  { brand: 'Aster', name: 'Linden Turtleneck', color: 'black', photo: ['1774897795463-e6e4618a4997', 'alexlarrondo'], sizes: 'S', src: [['Answear', 1790, { was: [[22, 2290], [6, 1790]], usual: 2290 }]] },
  { brand: 'Aster', name: 'Opal Long Dress', color: 'purple', photo: ['1779399722663-3c5de02f2cd0', 'olaszkolda'], sizes: 'S', src: [['Zalando', 3190, { was: [[29, 3190]] }]] },
  { brand: 'Rue Verte', name: 'Solene Mini Dress', color: 'green', photo: ['1779398645485-17bb1984e9a7', 'olaszkolda'], src: [['Shopbop', 3440, { was: [[31, 4300], [9, 3440]], usual: 4300 }]] },
  { brand: 'Fjell & Co', name: 'Regent Blazer Dress', color: 'blue', photo: ['1632991727906-8386e1388975', 'king_remus'], sizes: 'M', src: [['Zalando', 2690, { was: [[27, 2390], [4, 2690]] }]] },
  { brand: 'Aster', name: 'Fern Knit Sweater', color: 'cream', photo: ['1732813316061-b5b0fb1ceeec', 'yldrrrrm'], sizes: 'S', src: [['Answear', 1490, { was: [[30, 1990], [8, 1990], [1, 1490]], usual: 1990 }]] },
  { brand: 'Casa Olmo', name: 'Ines Button Skirt', color: 'white', photo: ['1789110519765-58b53b0b05d7', 'enginakyurt'], sizes: 'S', src: [['Zalando', 1990, { was: [[21, 1990]], stock: 'sold_out' }]] },
  { brand: 'Rue Verte', name: 'Paul Linen Shirt', color: 'white', photo: ['1713881587420-113c1c43e28a', 'tonnnyj'], sizes: 'M', src: [['Shopbop', 2580, { was: [[17, 2580]] }]] },
  { brand: 'Halo & Ray', name: 'Marlow Sunglasses', color: 'blue', photo: ['1653038282325-1f6a05c5f722', 'nasen'], src: [['Zalando', 3290, { was: [[34, 4290], [13, 3290]], usual: 4290 }]] },
  { brand: 'Halo & Ray', name: 'Cove Sunglasses', color: 'black', photo: ['1584036553516-bf83210aa16c', 'kiranck123'], src: [['Shopbop', 4080, { was: [[20, 4080]] }]] },
  { brand: 'Petra Vale', name: 'Iris Pearl Necklace', color: 'white', photo: ['1718072633087-47b595e99612', 'paulabustillos'], src: [['Answear', 890, { was: [[26, 1190], [1, 890]], usual: 1190 }]] },
  { brand: 'Petra Vale', name: 'Twist Bracelet', color: 'gold', photo: ['1602173574767-37ac01994b2a', 'natinati'], src: [['Zalando', 1290, { was: [[19, 1290]] }]] },
  { brand: 'Petra Vale', name: 'Meridian Watch', color: 'rose gold', photo: ['1590995505834-e5380bba1865', 'francoishurtaud'], target: 4500, src: [['Answear', 4990, { was: [[36, 5990], [12, 4990]], usual: 5990 }]] },
  { brand: 'Aster', name: 'Fringe Wool Scarf', color: 'burgundy', photo: ['1609803384069-19f3e5a70e75', 'susan_wilkinson'], src: [['Zalando', 1090, { was: [[23, 1390], [2, 1090]], usual: 1390 }]] },
  { brand: 'Nordvik', name: 'Frost Beanie', color: 'beige', photo: ['1674433859621-979ae6e39c1a', 'brandonzchrs'], src: [['Answear', 690, { was: [[15, 690]] }]] },
];
