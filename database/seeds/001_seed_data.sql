-- Controlled reference catalog seed data (roles, categories, crops, baseline sample market & weather data)

INSERT INTO roles (name, description) VALUES
  ('FARMER', 'Smallholder or commercial farmer managing farms and selling produce'),
  ('BUYER', 'Produce buyer, trader, wholesaler, or institution'),
  ('SUPPLIER', 'Agricultural input supplier selling seeds, fertilizer, and tools'),
  ('EXPERT', 'Agricultural extension worker, agronomist, or veterinarian'),
  ('MACHINERY_PROVIDER', 'Agricultural machinery rental provider'),
  ('TRANSPORT_PROVIDER', 'Agricultural transport and logistics provider'),
  ('COOPERATIVE_MANAGER', 'Cooperative administrator managing collective members and sales'),
  ('ADMIN', 'Platform administrator for verification, moderation, and audit')
ON CONFLICT (name) DO NOTHING;

INSERT INTO product_categories (code, name, description) VALUES
  ('CEREALS', 'Cereals', 'Teff, wheat, maize, sorghum, barley'),
  ('PULSES', 'Pulses', 'Haricot beans, chickpeas, lentils, faba beans'),
  ('OILSEEDS', 'Oilseeds', 'Sesame, noug, linseed'),
  ('VEGETABLES', 'Vegetables', 'Onion, tomato, potato, cabbage'),
  ('FRUITS', 'Fruits', 'Banana, avocado, mango, papaya'),
  ('COFFEE', 'Coffee', 'Washed and unwashed Ethiopian coffee'),
  ('LIVESTOCK', 'Livestock', 'Cattle, sheep, goats, poultry'),
  ('LIVESTOCK_PRODUCTS', 'Livestock Products', 'Milk, honey, butter, eggs')
ON CONFLICT (code) DO NOTHING;

INSERT INTO crops (code, name, category, description) VALUES
  ('TEFF', 'Teff', 'CEREALS', 'Staple highland cereal crop; prefers well-drained loam or vertisol soils'),
  ('MAIZE', 'Maize', 'CEREALS', 'High-yield cereal crop; sensitive to moisture stress at tasseling'),
  ('WHEAT', 'Wheat', 'CEREALS', 'Highland cereal; monitor for yellow rust'),
  ('SORGHUM', 'Sorghum', 'CEREALS', 'Drought-tolerant cereal suited to semi-arid lowlands'),
  ('COFFEE', 'Coffee', 'COFFEE', 'Perennial cash crop thriving in shaded highland Nitisols'),
  ('HARICOT_BEAN', 'Haricot Bean', 'PULSES', 'Nitrogen-fixing legume; fast-maturing lowland/midland pulse'),
  ('SESAME', 'Sesame', 'OILSEEDS', 'High-value export oilseed suited to warm, well-drained areas'),
  ('POTATO', 'Potato', 'VEGETABLES', 'Cool highland tuber crop; watch for late blight'),
  ('ONION', 'Onion', 'VEGETABLES', 'Irrigated bulb crop with strong domestic demand'),
  ('TOMATO', 'Tomato', 'VEGETABLES', 'High-value horticultural crop; drip irrigation recommended')
ON CONFLICT (code) DO NOTHING;
