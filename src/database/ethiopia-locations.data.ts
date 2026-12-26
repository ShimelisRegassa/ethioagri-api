export interface EthiopiaZoneSeed {
  code: string;
  nameEn: string;
  woredas: string[];
}

export interface EthiopiaRegionSeed {
  code: string;
  nameEn: string;
  nameOm: string;
  nameAm: string;
  zones: EthiopiaZoneSeed[];
}

/**
 * Complete Ethiopian administrative hierarchy (14 Regions & Chartered Cities,
 * 116 Zones / Sub-Cities, 1,256 Woredas) sourced from OCHA/CSA Ethiopia COD-PS 2026.
 */
export const ETHIOPIA_ADMIN_HIERARCHY: EthiopiaRegionSeed[] = [
  {
    "code": "ET-OR",
    "nameEn": "Oromia",
    "nameOm": "Oromiyaa",
    "nameAm": "ኦሮሚያ",
    "zones": [
      {
        "code": "ZN-OR-WW",
        "nameEn": "West Wollega",
        "woredas": [
          "Ayira",
          "Babo",
          "Begi",
          "Boji Chekorsa",
          "Boji Dirmeji",
          "Gaji",
          "Gimbi",
          "Gimbi town",
          "Gudetu Kondole",
          "Guliso",
          "Haru",
          "Homa",
          "Jarso (West Wellega)",
          "Kiltu Kara",
          "Lalo Asabi",
          "Leta Sibu",
          "Mana Sibu",
          "Mendi town",
          "Nejo",
          "Nejo town",
          "Nole Kaba",
          "Sayo Nole",
          "Yubdo"
        ]
      },
      {
        "code": "ZN-OR-EW",
        "nameEn": "East Wollega",
        "woredas": [
          "Bila Seyo",
          "Boneya Boshe",
          "Diga",
          "Gida Ayana",
          "Gobu Seyo",
          "Guto Gida",
          "Haro Limu",
          "Ibantu",
          "Jimma Arjo",
          "Kiremu",
          "Leka Dulecha",
          "Limu (OR)",
          "Nekemte town",
          "Nunu Kumba",
          "Sasiga",
          "Sibu Sire",
          "Wama Hagalo",
          "Wayu Tuka"
        ]
      },
      {
        "code": "ZN-OR-IL",
        "nameEn": "Illubabor",
        "woredas": [
          "Ale",
          "Alge Sachi",
          "Becho (Ilu Aba Bora)",
          "Bilo Nopha",
          "Bure (OR)",
          "Darimu",
          "Didu",
          "Dorani",
          "Halu /Huka",
          "Hurumu",
          "Metu Zuria",
          "Metu town",
          "Sale Nono",
          "Yayu"
        ]
      },
      {
        "code": "ZN-OR-JM",
        "nameEn": "Jimma",
        "woredas": [
          "Agaro town",
          "Botor Tolay",
          "Chora (Jimma)",
          "Dedo",
          "Gera",
          "Goma",
          "Gumay",
          "Jimma town",
          "Kersa (Jimma)",
          "Limu Kosa",
          "Limu Seka",
          "Mancho",
          "Mena (Jimma)",
          "Nono Benja",
          "Omo Beyam",
          "Omo Nada",
          "Seka Chekorsa",
          "Sekoru",
          "Setema",
          "Shebe Sambo",
          "Sigmo",
          "Tiro Afeta"
        ]
      },
      {
        "code": "ZN-OR-WS",
        "nameEn": "West Shewa",
        "woredas": [
          "Abuna Ginde Beret",
          "Ada'a Berga (Adda Berga)",
          "Ambo Zuria",
          "Ambo town",
          "Bako Tibe",
          "Cheliya",
          "Cobi",
          "Dano",
          "Dendi",
          "Ejere /Addis Alem",
          "Ejersa Lafo",
          "Ginde Beret",
          "Holeta town",
          "Ifata",
          "Illu Galan",
          "Jeldu",
          "Jibat",
          "Liban Jawi",
          "Meta Robi",
          "Meta Walkite",
          "Mida Kegn",
          "Nono",
          "Tikur Enchini",
          "Toke Kutaye",
          "Welmera"
        ]
      },
      {
        "code": "ZN-OR-NS",
        "nameEn": "North Shewa",
        "woredas": [
          "Abichugna Gne'a",
          "Aleltu",
          "Bereh",
          "Chancho town",
          "Debre Libanos",
          "Degem",
          "Dera (OR)",
          "Fiche town",
          "Garba Guracha",
          "Gerar Jarso",
          "Hidabu Abote",
          "Jida",
          "Kimbibit",
          "Kuyu",
          "Mulo",
          "Sendafa town",
          "Sheno town",
          "Sululta (OR)",
          "Wara Jarso",
          "Wuchale",
          "Yaya Gulele"
        ]
      },
      {
        "code": "ZN-OR-ES",
        "nameEn": "East Shewa",
        "woredas": [
          "Ada'a",
          "Adama",
          "Adama Tulu Jido Kombolcha",
          "Adama town",
          "Akaki",
          "Batu town",
          "Bishoftu town",
          "Bora (OR)",
          "Boset",
          "Dugda",
          "Fentale",
          "Gimbichu",
          "Liben Chukala",
          "Lome (OR)",
          "Metehara town",
          "Mojo town"
        ]
      },
      {
        "code": "ZN-OR-AR",
        "nameEn": "Arsi",
        "woredas": [
          "Amigna",
          "Aseko",
          "Asela town",
          "Bele Gesgar",
          "Bokoji town",
          "Chole",
          "Degeluna Tijo",
          "Dera town",
          "Diksis",
          "Dodota",
          "Golocha",
          "Guna",
          "Hitosa",
          "Inkolo Wabe",
          "Jeju",
          "Limu Bilbilo",
          "Lude Hitosa",
          "Merti",
          "Munessa",
          "Robe",
          "Seru",
          "Shanan Kolu",
          "Shirka",
          "Sire",
          "Sude",
          "Tena",
          "Tiyo",
          "Ziway Dugda"
        ]
      },
      {
        "code": "ZN-OR-WH",
        "nameEn": "West Hararghe",
        "woredas": [
          "Anchar",
          "Bedesa town",
          "Boke",
          "Burqua Dhintu",
          "Chiro Zuria",
          "Chiro town",
          "Daro Lebu",
          "Doba",
          "Gemechis",
          "Goba Koricha",
          "Gumbi Bordede",
          "Habro",
          "Hawi Gudina",
          "Kuni /Oda Bultum",
          "Mesela /Shen Duggoo",
          "Mieso",
          "Tulo (OR)"
        ]
      },
      {
        "code": "ZN-OR-EH",
        "nameEn": "East Hararghe",
        "woredas": [
          "Babile (OR)",
          "Babile town",
          "Bedeno",
          "Chinaksen",
          "Deder",
          "Deder town",
          "Fedis",
          "Girawa",
          "Golo Oda",
          "Goro Gutu",
          "Goro Muti",
          "Gursum (OR)",
          "Haro Maya",
          "Jarso (East Hararge)",
          "Kersa (East Hararge)",
          "Kombolcha",
          "Kumbi",
          "Kurfa Chele",
          "Maya town",
          "Mekanisa Oromo",
          "Melka Balo",
          "Meta",
          "Meyu Muleke",
          "Midhaga Tola"
        ]
      },
      {
        "code": "ZN-OR-BL",
        "nameEn": "Bale",
        "woredas": [
          "Agarfa",
          "Berbere",
          "Dinsho",
          "Gasera",
          "Goba (OR)",
          "Goba town",
          "Goro (Bale)",
          "Gura Damole",
          "Harena Buluk",
          "Mena (Bale)",
          "Robe town",
          "Sinana"
        ]
      },
      {
        "code": "ZN-OR-BR",
        "nameEn": "Borena",
        "woredas": [
          "Dilo",
          "Dire",
          "Dubluk",
          "Elwaya",
          "Gomole",
          "Guchi",
          "Miyo",
          "Moyale (OR)",
          "Teltale",
          "Yabelo",
          "Yabelo town"
        ]
      },
      {
        "code": "ZN-OR-SW",
        "nameEn": "South West Shewa",
        "woredas": [
          "Ameya",
          "Becho (SW Shewa)",
          "Dawo",
          "Goro (SW Shewa)",
          "Ilu",
          "Kersana Malima",
          "Sebeta Hawas",
          "Seden Sodo",
          "Sodo Daci",
          "Tole",
          "Waliso",
          "Wenchi",
          "Woliso town"
        ]
      },
      {
        "code": "ZN-OR-GJ",
        "nameEn": "Guji",
        "woredas": [
          "Adola",
          "Adola town",
          "Aga Wayu",
          "Ana Sora",
          "Arda Jila",
          "Bore",
          "Dama",
          "Girja /Harenfema",
          "Haro Walabu",
          "Odo Shakiso",
          "Saba Boru",
          "Shakiso town",
          "Uraga",
          "Wadera"
        ]
      },
      {
        "code": "ZN-OR-WG",
        "nameEn": "West Guji",
        "woredas": [
          "Abaya",
          "Birbirsa Kojowa",
          "Bule Hora",
          "Bule Hora town",
          "Dugda Dawa",
          "Gelana (West Guji)",
          "Hambela Wamena",
          "Kercha",
          "Kercha town",
          "Melka Soda",
          "Suro Berguda"
        ]
      },
      {
        "code": "ZN-OR-BN",
        "nameEn": "Buno Bedele",
        "woredas": [
          "Bedele Zuria",
          "Bedele town",
          "Borecha",
          "Chora (Buno Bedele)",
          "Chwaka",
          "Dabo Hana",
          "Dedesa",
          "Dega",
          "Gechi",
          "Meko"
        ]
      },
      {
        "code": "ZN-OR-WA",
        "nameEn": "West Arsi",
        "woredas": [
          "Adaba",
          "Arsi Negele",
          "Arsi Negele town",
          "Dodola",
          "Dodola town",
          "Gedeb Asasa",
          "Heban Arsi",
          "Kofele",
          "Kofele town",
          "Kokosa",
          "Kore",
          "Nenesebo",
          "Shala",
          "Shashemene",
          "Shashemene town",
          "Siraro",
          "Wondo"
        ]
      },
      {
        "code": "ZN-OR-KW",
        "nameEn": "Kelem Wollega",
        "woredas": [
          "Anfilo",
          "Dale Sadi",
          "Dale Wabera",
          "Denbi Dollo town",
          "Gawo Kebe",
          "Gidami",
          "Hawa Galan",
          "Jimma Horo",
          "Lalo Kile",
          "Sayo",
          "Sedi Chenka",
          "Yama Logi Welel"
        ]
      },
      {
        "code": "ZN-OR-HG",
        "nameEn": "Horo Guduru Wollega",
        "woredas": [
          "Ababo",
          "Abay Chomen",
          "Abe Dongoro",
          "Amuru",
          "Choman Guduru",
          "Guduru",
          "Horo",
          "Horo Buluk",
          "Jarte Jardega",
          "Jimma Genete",
          "Jimma Rare",
          "Shambu town",
          "Sulula Finca'a"
        ]
      },
      {
        "code": "ZN-OR-SF",
        "nameEn": "Sheger City",
        "woredas": [
          "Burayu",
          "Eka Tafo",
          "Furi",
          "Galan",
          "Galan Gudo",
          "Gefersa Guje",
          "Koye",
          "Kura Jida",
          "Mana Abichu",
          "Melka Nonno",
          "Sebeta",
          "Sululta"
        ]
      },
      {
        "code": "ZN-OR-EB",
        "nameEn": "East Bale",
        "woredas": [
          "Dawe Ketchen",
          "Dawe Serer",
          "Ginir",
          "Ginir town",
          "Gololcha Bale",
          "Lege Hida",
          "Rayitu",
          "Seweyna"
        ]
      },
      {
        "code": "ZN-OR-EBR",
        "nameEn": "East Borena",
        "woredas": [
          "Arero",
          "Dhas",
          "Gora Dola",
          "Gumi Idalo",
          "Liben",
          "Meda Welabu",
          "Negele town",
          "Wachile",
          "West Welabu"
        ]
      }
    ]
  },
  {
    "code": "ET-AM",
    "nameEn": "Amhara",
    "nameOm": "Amaaraa",
    "nameAm": "አማራ",
    "zones": [
      {
        "code": "ZN-AM-NG",
        "nameEn": "North Gondar",
        "woredas": [
          "Addi Arekay",
          "Beyeda",
          "Dabat",
          "Dabat town",
          "Debark",
          "Debark town",
          "Janamora",
          "Telemt"
        ]
      },
      {
        "code": "ZN-AM-SG",
        "nameEn": "South Gondar",
        "woredas": [
          "Adiss Zemen town",
          "Andabet /West Esite",
          "Debre Tabor town",
          "Dera (AM)",
          "East Esite",
          "Ebenat",
          "Ebenat town",
          "Farta",
          "Fogera",
          "Guna Begemider",
          "Hamusit town",
          "Lay Gayint",
          "Libokemekem",
          "Mekan Eyesuse",
          "Mena Meketewa",
          "Nefas Mewicha town",
          "Sede Muja",
          "Semada",
          "Tach Gayint",
          "Wegeda town",
          "Woreta town"
        ]
      },
      {
        "code": "ZN-AM-NW",
        "nameEn": "North Wollo",
        "woredas": [
          "Angot",
          "Bugna",
          "Dawunt",
          "Filakit town",
          "Gashena town",
          "Gazo",
          "Gidan",
          "Guba Lafto",
          "Habru",
          "Hara town",
          "Kobo town",
          "Lalibela town",
          "Lasta",
          "Meket",
          "Mersa town",
          "Raya Kobo",
          "Wadla",
          "Woldiya town"
        ]
      },
      {
        "code": "ZN-AM-SW",
        "nameEn": "South Wollo",
        "woredas": [
          "Akeseta town",
          "Albuko",
          "Ambasel",
          "Argoba",
          "Borena /Debresina",
          "Degolo town",
          "Delanta",
          "Dessie Zuria",
          "Dessie town",
          "Gimeba town",
          "Harbu town",
          "Hike town",
          "Jama",
          "Kalu",
          "Kelala town",
          "Kelela",
          "Kombolcha town",
          "Kutaber",
          "Legambo",
          "Legehida",
          "Mehal Sayint",
          "Mekane Selam town",
          "Mekdela",
          "Sayint",
          "Tenta",
          "Thehulederie",
          "Wegde",
          "Wegedi town",
          "Wegel tena town",
          "Were Ilu",
          "Wereilu town",
          "Worebabu"
        ]
      },
      {
        "code": "ZN-AM-NS",
        "nameEn": "North Shewa (Amhara)",
        "woredas": [
          "Aleme Ketma town",
          "Angolelana Tera",
          "Ankober",
          "Antsokiya",
          "Arerti town",
          "Assagirt",
          "Ataye town",
          "Basona Worena",
          "Berehet",
          "Debre Berhan town",
          "Debre Sina town",
          "Eferatana Gidem",
          "Enewari town",
          "Ensaro",
          "Gishe Rabel",
          "Hagere Mariam",
          "Kewet",
          "Mehal Meda town",
          "Menze Gera Midir",
          "Menze Keya Gabriel",
          "Menze Lalo Midir",
          "Menze Mama Midir",
          "Merhabete",
          "Mida Woremo",
          "Minjar Shenkora",
          "Mojan Wedera",
          "Molale town",
          "Moretna Jiru",
          "Shoa Robit",
          "Siya Debirna Wayu",
          "Tarema Ber",
          "Tulefa town"
        ]
      },
      {
        "code": "ZN-AM-EG",
        "nameEn": "East Gojjam",
        "woredas": [
          "Amanuel town",
          "Aneded",
          "Awabel",
          "Baso Liben",
          "Bechena town",
          "Bibugn",
          "Debay Telatgen",
          "Debre Elias",
          "Debre Markos town",
          "Debrework town",
          "Dejen",
          "Dejen town",
          "Enarj Enawga",
          "Enebse Sarmder",
          "Enemay",
          "Goncha Siso Enebse",
          "Gundwoin town",
          "Guzamn",
          "Hulet Ej Enese",
          "Lumame town",
          "Merto Lemariyam town",
          "Michakel",
          "Mota town",
          "Sedae",
          "Senan",
          "Shebel Bernta"
        ]
      },
      {
        "code": "ZN-AM-WG",
        "nameEn": "West Gojjam",
        "woredas": [
          "Bure (AM)",
          "Bure town",
          "Dega Damot",
          "Dembecha",
          "Denbecha town",
          "Finote Selam town",
          "Jabi Tehnan",
          "Jiga town",
          "Quarit",
          "Sekela",
          "Shendi town",
          "Wemberma"
        ]
      },
      {
        "code": "ZN-AM-WH",
        "nameEn": "Wag Hemra",
        "woredas": [
          "Abergele (AM)",
          "Amde Work town",
          "Dehana",
          "Gaz Gibla",
          "Sahila",
          "Sekota",
          "Sekota town",
          "Tsagbeji",
          "Zequala"
        ]
      },
      {
        "code": "ZN-AM-AW",
        "nameEn": "Agew Awi",
        "woredas": [
          "Adiss Kidame town",
          "Agew Gimija Bet town",
          "Ankasha",
          "Ayehu Guwagusa",
          "Banja",
          "Chagni town",
          "Dangila",
          "Dangila town",
          "Fagta Lakoma",
          "Fendika town",
          "Guagusa Shikudad",
          "Guangua",
          "Injibara town",
          "Jawi",
          "Tilili town",
          "Zigem town"
        ]
      },
      {
        "code": "ZN-AM-OR",
        "nameEn": "Oromia Zone (Amhara)",
        "woredas": [
          "Artuma Fursi",
          "Bati",
          "Bati town",
          "Chef Robit town",
          "Dewa Cheffa",
          "Dewa Harewa",
          "Jilye Tumuga",
          "Kemisie town",
          "Senbete town"
        ]
      },
      {
        "code": "ZN-AM-CG",
        "nameEn": "Central Gondar",
        "woredas": [
          "Alefa",
          "Amba Giorgis town",
          "Aykel town",
          "Chilga 1",
          "Chilga 2",
          "East Belesa",
          "East Dembia",
          "Gondar town",
          "Gonder Zuria",
          "Kinfaz Begela",
          "Kolla Debba town",
          "Lay Armacho",
          "Masero Denb /Central Armacho",
          "Shawra town",
          "Tach Armacho",
          "Takusa",
          "Tegede",
          "Wegera",
          "West Belesa",
          "West Dembiya"
        ]
      },
      {
        "code": "ZN-AM-WGD",
        "nameEn": "West Gondar",
        "woredas": [
          "Adagn Ager Chaqo",
          "Gendawuha town",
          "Metema",
          "Metema Yohanes town",
          "Midre Genet",
          "Mirab Armacho",
          "Quara"
        ]
      },
      {
        "code": "ZN-AM-NGJ",
        "nameEn": "North Gojjam",
        "woredas": [
          "Adete town",
          "Bahir Dar Zuria",
          "Debub Achefer",
          "Debub Mecha",
          "Dure Bete",
          "Gonje",
          "Mecha",
          "Merawi town",
          "Semen Achefer",
          "Yilmana Densa"
        ]
      },
      {
        "code": "ZN-AM-BD",
        "nameEn": "Bahir Dar Special Zone",
        "woredas": [
          "Bahir Dar town",
          "Deq",
          "Meshenti town",
          "Tis Abay town",
          "Zege town"
        ]
      }
    ]
  },
  {
    "code": "ET-SI",
    "nameEn": "Sidama",
    "nameOm": "Sidaamaa",
    "nameAm": "ሲዳማ",
    "zones": [
      {
        "code": "ZN-SD-HW",
        "nameEn": "Hawassa City Administration",
        "woredas": [
          "Addis Ketema",
          "Bahil Adarash",
          "Hawela Tula",
          "Hayk Dar",
          "Mehal",
          "Menaharia",
          "Misrak",
          "Tabor"
        ]
      },
      {
        "code": "ZN-SD-NR",
        "nameEn": "Northern Sidama",
        "woredas": [
          "Bilate Zuria",
          "Boricha",
          "Gorche",
          "Hawassa Zuria",
          "Hawela",
          "Leku town",
          "Malga",
          "Shebe Dino",
          "Wondo-Genet",
          "Wondo-Genet town"
        ]
      },
      {
        "code": "ZN-SD-CT",
        "nameEn": "Central Sidama",
        "woredas": [
          "Arbegona",
          "Dale",
          "Darara",
          "Loka Abaya",
          "Shafamo",
          "Wonosho",
          "Yirgalem town"
        ]
      },
      {
        "code": "ZN-SD-SR",
        "nameEn": "Southern Sidama",
        "woredas": [
          "Aleta Chuko",
          "Aleta Wendo",
          "Aleta Wondo town",
          "Bursa",
          "Chirone",
          "Chuko town",
          "Dara",
          "Dara Otilicho",
          "Hulla",
          "Teticha"
        ]
      },
      {
        "code": "ZN-SD-ES",
        "nameEn": "Eastern Sidama",
        "woredas": [
          "Aroresa",
          "Bensa",
          "Bona Zuria",
          "Bura",
          "Chabe Gambeltu",
          "Chire",
          "Daella",
          "Daye town",
          "Hokko"
        ]
      }
    ]
  },
  {
    "code": "ET-CE",
    "nameEn": "Central Ethiopia",
    "nameOm": "Itoophiyaa Giddugaleessaa",
    "nameAm": "ማዕከላዊ ኢትዮጵያ",
    "zones": [
      {
        "code": "ZN-CE-KB",
        "nameEn": "Kebena Special Woreda",
        "woredas": [
          "Kebena Special"
        ]
      },
      {
        "code": "ZN-CE-GR",
        "nameEn": "Gurage",
        "woredas": [
          "Abeshege",
          "Cheha",
          "Emdebir town",
          "Endiguagn",
          "Enemor Ener",
          "Enor Ener",
          "Ezha",
          "Gedebano Gutazer Welene",
          "Geta",
          "Gumer",
          "Muhur Na Aklil",
          "Welkite town"
        ]
      },
      {
        "code": "ZN-CE-HD",
        "nameEn": "Hadiya",
        "woredas": [
          "Ameka",
          "Analemmo",
          "Duna",
          "Gibe",
          "Gimbichu town",
          "Gombora",
          "Hosaena town",
          "Jajura town",
          "Lemmo",
          "Mirab Badowach",
          "Mirab Soro",
          "Misha",
          "Misrak Badawacho",
          "Shashogo",
          "Shone town",
          "Siraro Badawacho",
          "Soro"
        ]
      },
      {
        "code": "ZN-CE-KM",
        "nameEn": "Kembata",
        "woredas": [
          "Adilo",
          "Angacha",
          "Damboya",
          "Doyogena",
          "Durame town",
          "Hadero Tunto",
          "Hadero town",
          "Kacha Bira",
          "Kediada Gambela",
          "Shinshincho town"
        ]
      },
      {
        "code": "ZN-CE-EG",
        "nameEn": "East Gurage",
        "woredas": [
          "Bui town",
          "Butajira town",
          "Debub Sodo",
          "Meskan",
          "Misrak Meskan",
          "Sodo"
        ]
      },
      {
        "code": "ZN-CE-HL",
        "nameEn": "Halaba",
        "woredas": [
          "Atote Ulo",
          "Kulito town",
          "Wera",
          "Wera Djo"
        ]
      },
      {
        "code": "ZN-CE-SL",
        "nameEn": "Silt'e",
        "woredas": [
          "Alicho Woriro",
          "Dalocha",
          "Kibet town",
          "Lanfero",
          "Mierab Azenet Berbere",
          "Misrak Azenet Berbere",
          "Misrak Siltie",
          "Mito",
          "Sankura",
          "Siltie",
          "Tora town",
          "Worabe town",
          "Wulbareg"
        ]
      },
      {
        "code": "ZN-CE-YM",
        "nameEn": "Yem",
        "woredas": [
          "Deri Saja zuria",
          "Fofa",
          "Saja town",
          "Toba"
        ]
      },
      {
        "code": "ZN-CE-MR",
        "nameEn": "Mareko Special Woreda",
        "woredas": [
          "Mareko Special"
        ]
      },
      {
        "code": "ZN-CE-TB",
        "nameEn": "Tembaro Special Woreda",
        "woredas": [
          "Tembaro Special"
        ]
      }
    ]
  },
  {
    "code": "ET-SE",
    "nameEn": "South Ethiopia",
    "nameOm": "Itoophiyaa Kibbaa",
    "nameAm": "ደቡብ ኢትዮጵያ",
    "zones": [
      {
        "code": "ZN-SE-WL",
        "nameEn": "Wolaita",
        "woredas": [
          "Abela Abaya",
          "Areka town",
          "Bale Awassa town",
          "Bayera Koyesha",
          "Boditi town",
          "Boloso Bombe",
          "Boloso Sore",
          "Damot Gale",
          "Damot Pullasa",
          "Damot Sore",
          "Damot Woide",
          "Duguna Fango",
          "Gesuba town",
          "Gununo Hamus town",
          "Hobicha Abaya",
          "Humbo",
          "Kawo Koyesha",
          "Kindo Daddaye",
          "Kindo Koyesha",
          "Ofa",
          "Sodo Zuria",
          "Sodo town",
          "Tebela town"
        ]
      },
      {
        "code": "ZN-SE-GM",
        "nameEn": "Gamo",
        "woredas": [
          "Arba Minch Zuria",
          "Arba Minch town",
          "Birbir town",
          "Bonke",
          "Boreda",
          "Chencha Zuriya",
          "Chencha town",
          "Daramalo",
          "Dita",
          "Gacho Baba",
          "Garda Marta",
          "Geressie",
          "Geressie town",
          "Kemba Zuria",
          "Kemba town",
          "Kogota /Ezo",
          "Kucha",
          "Kucha Alpha",
          "Mirab Abaya",
          "Selamber town"
        ]
      },
      {
        "code": "ZN-SE-GF",
        "nameEn": "Gofa",
        "woredas": [
          "Beto town",
          "Buleqi town",
          "Denba Gofa",
          "Gezei Gofa",
          "Laha town",
          "Melekoza",
          "Melo Gada",
          "O'yida",
          "Sawla town",
          "Uba Debre Tsehay",
          "Zala"
        ]
      },
      {
        "code": "ZN-SE-BS",
        "nameEn": "Basketo",
        "woredas": [
          "Basketo Special",
          "Laska town"
        ]
      },
      {
        "code": "ZN-SE-AR",
        "nameEn": "Ari",
        "woredas": [
          "Baka Dawula",
          "Gelila town",
          "Jinka town",
          "North Ari",
          "South Ari",
          "Wub Ari"
        ]
      },
      {
        "code": "ZN-SE-AL",
        "nameEn": "Ale",
        "woredas": [
          "Alle Special"
        ]
      },
      {
        "code": "ZN-SE-GR",
        "nameEn": "Gardula (Derashe)",
        "woredas": [
          "Derashe",
          "Gidole town"
        ]
      },
      {
        "code": "ZN-SE-KR",
        "nameEn": "Koore",
        "woredas": [
          "Amaro",
          "Kele town"
        ]
      },
      {
        "code": "ZN-SE-KN",
        "nameEn": "Konso",
        "woredas": [
          "Karat Zuria",
          "Karat town",
          "Kena",
          "Kolme",
          "Segen Zuria"
        ]
      },
      {
        "code": "ZN-SE-BR",
        "nameEn": "Burji",
        "woredas": [
          "Burji"
        ]
      },
      {
        "code": "ZN-SE-GD",
        "nameEn": "Gedeo",
        "woredas": [
          "Bule",
          "Chelelektu town",
          "Churso",
          "Dila Zuria",
          "Dila town",
          "Gedeb",
          "Gedeb town",
          "Kochere",
          "Rape",
          "Wenago",
          "Wonago town",
          "Yirgachefe",
          "Yirgachefe town"
        ]
      },
      {
        "code": "ZN-SE-SO",
        "nameEn": "South Omo",
        "woredas": [
          "Bena Tsemay",
          "Dasenech /Kuraz",
          "Hamer",
          "Malie",
          "Nyngatom",
          "Salamago",
          "Turmi town"
        ]
      }
    ]
  },
  {
    "code": "ET-SW",
    "nameEn": "South West Ethiopia",
    "nameOm": "Itoophiyaa Kibba Lixaa",
    "nameAm": "ደቡብ ምዕራብ ኢትዮጵያ",
    "zones": [
      {
        "code": "ZN-SWE-SK",
        "nameEn": "Sheka",
        "woredas": [
          "Anderacha",
          "Masha",
          "Masha town",
          "Tepi",
          "Yeki"
        ]
      },
      {
        "code": "ZN-SWE-KF",
        "nameEn": "Keffa",
        "woredas": [
          "Adiyio",
          "Awurada town",
          "Bita",
          "Bonga town",
          "Chena",
          "Cheta",
          "Decha",
          "Deka town",
          "Gesha",
          "Gewata",
          "Gimbo",
          "Goba (SW)",
          "Saylem",
          "Shishinda town",
          "Shisho Ande",
          "Tullo",
          "Wacha town"
        ]
      },
      {
        "code": "ZN-SWE-BS",
        "nameEn": "Bench Sheko",
        "woredas": [
          "Biftu town",
          "Debub Bench",
          "Gidi Bench",
          "Gurafereda",
          "Mizan Aman town",
          "Semen Bench",
          "Shay Bench",
          "Sheko",
          "Sheko town",
          "Size town"
        ]
      },
      {
        "code": "ZN-SWE-DW",
        "nameEn": "Dawro",
        "woredas": [
          "Disa",
          "Esara",
          "Gena",
          "Gesa town",
          "Kachi",
          "Loma",
          "Mareka",
          "Mari Mansa",
          "Tercha Zuriya",
          "Tercha town",
          "Tocha",
          "Zabagazo"
        ]
      },
      {
        "code": "ZN-SWE-WO",
        "nameEn": "West Omo",
        "woredas": [
          "Bachuma town",
          "Bero",
          "Gachit",
          "Gori Gesha",
          "Jemu town",
          "Maji",
          "Maji Tum town",
          "Menit Goldiye",
          "Menit Shasha",
          "Surma"
        ]
      },
      {
        "code": "ZN-SWE-KN",
        "nameEn": "Konta",
        "woredas": [
          "Amaya town",
          "Ameya Zuria",
          "Chida town",
          "Elahanchano",
          "Konta Koysha"
        ]
      }
    ]
  },
  {
    "code": "ET-TI",
    "nameEn": "Tigray",
    "nameOm": "Tigraay",
    "nameAm": "ትግራይ",
    "zones": [
      {
        "code": "ZN-TG-NW",
        "nameEn": "North Western Tigray",
        "woredas": [
          "Adi Daero",
          "Asgede",
          "Endabaguna town",
          "Laelay Koraro",
          "Laelay Tselemti",
          "Maekel Adiyabo",
          "May Tsebri town",
          "Seyemti Adyabo",
          "Sheraro town",
          "Shire Endaslasie town",
          "Tahtay Adiyabo",
          "Tahtay Koraro",
          "Tselemti /West Telemt",
          "Tsimbla",
          "Zana"
        ]
      },
      {
        "code": "ZN-TG-CT",
        "nameEn": "Central Tigray",
        "woredas": [
          "Abergele (TG)",
          "Abiy Adi town",
          "Adet",
          "Adwa",
          "Adwa town",
          "Aheferom",
          "Ahsea",
          "Axum town",
          "Chila",
          "Egela",
          "Emba Sieneti",
          "Endaba Tsahma",
          "Endafelasi",
          "Enticho town",
          "Hahayle",
          "Keyhe tekli",
          "Kola Tembien",
          "Laelay Maychew",
          "Naeder",
          "Rama Adi Arbaete",
          "Tahtay Maychew",
          "Tanqua Melashe"
        ]
      },
      {
        "code": "ZN-TG-ET",
        "nameEn": "Eastern Tigray",
        "woredas": [
          "Adigrat town",
          "Agulae",
          "Atsbi",
          "Atsbi town",
          "Bizet",
          "Edaga Hamus town",
          "Erob",
          "Freweyni town",
          "Ganta Afeshum",
          "Geraleta",
          "Gulo Mekeda",
          "Hawzen",
          "Hawzen town",
          "Kilte Awulaelo",
          "Sebuha Saesie",
          "Tsaeda Emba",
          "Wukro town",
          "Zala Anbesa town"
        ]
      },
      {
        "code": "ZN-TG-ST",
        "nameEn": "Southern Tigray",
        "woredas": [
          "Alamata town",
          "Bora (TG)",
          "Chercher",
          "Emba Alaje",
          "Endamehoni",
          "Korem town",
          "Maichew town",
          "Mekhoni town",
          "Neqsege",
          "Ofla",
          "Raya Alamata",
          "Raya Azebo",
          "Selewa",
          "Zata"
        ]
      },
      {
        "code": "ZN-TG-SET",
        "nameEn": "South Eastern Tigray",
        "woredas": [
          "Adigudom",
          "Degua Temben",
          "Enderta",
          "Hagere Selam town",
          "Hintalo",
          "Saharti",
          "Samre",
          "Wajirat"
        ]
      },
      {
        "code": "ZN-TG-MK",
        "nameEn": "Mekelle Special Zone",
        "woredas": [
          "Adihaki Sub City",
          "Ayder Sub City",
          "Hadnet Sub City",
          "Hawelti Sub City",
          "Kuiha Sub City",
          "Qedamay Weyane Sub City",
          "Semen Sub City"
        ]
      },
      {
        "code": "ZN-TG-WT",
        "nameEn": "Western Tigray",
        "woredas": [
          "Awra",
          "Dansha town",
          "Kafta Humera",
          "Korarit",
          "May Gaba",
          "May Kadra",
          "Setit Humera town",
          "Tsegede",
          "Welkait"
        ]
      }
    ]
  },
  {
    "code": "ET-SO",
    "nameEn": "Somali",
    "nameOm": "Soomaalee",
    "nameAm": "ሶማሌ",
    "zones": [
      {
        "code": "ZN-SM-ST",
        "nameEn": "Sitti",
        "woredas": [
          "Afdem",
          "Ayisha",
          "Daymeed",
          "Dembel",
          "Dhunyar",
          "Erer (SM)",
          "Gablalu",
          "Gota-Biki",
          "Hadhagala",
          "Miesso",
          "Shinile"
        ]
      },
      {
        "code": "ZN-SM-FF",
        "nameEn": "Fafan",
        "woredas": [
          "Aw-Bare",
          "Babile (SM)",
          "Goljano",
          "Gursum (SM)",
          "Harawo",
          "Haroreys",
          "Harshin",
          "Jigjiga town",
          "Kebribayah town",
          "Kebribeyah",
          "Koran /Mulla",
          "Shabeeley",
          "Tuliguled",
          "Wajale town"
        ]
      },
      {
        "code": "ZN-SM-JR",
        "nameEn": "Jarar",
        "woredas": [
          "Ararso",
          "Aware",
          "Bilcil-Bur",
          "Burqod",
          "Daror",
          "Degahabur town",
          "Degehabur",
          "Degehamedo",
          "Dig",
          "Gashamo",
          "Gunagado",
          "Yocale"
        ]
      },
      {
        "code": "ZN-SM-ER",
        "nameEn": "Erer",
        "woredas": [
          "Fik",
          "Hamero",
          "Lagahida",
          "Meyumuluka",
          "Qubi",
          "Salahad",
          "Wangey",
          "Yahob"
        ]
      },
      {
        "code": "ZN-SM-KR",
        "nameEn": "Korahe",
        "woredas": [
          "Bodaley",
          "Debeweyin",
          "El-Ogaden",
          "Goglo",
          "Higloley",
          "Kebridehar",
          "Kebridehar town",
          "Lasdhankayre",
          "Marsin",
          "Shaygosh",
          "Shilabo"
        ]
      },
      {
        "code": "ZN-SM-SH",
        "nameEn": "Shabelle",
        "woredas": [
          "Aba-Korow",
          "Adadle",
          "Berocano",
          "Danan",
          "East Imi",
          "Elale",
          "Ferfer",
          "Gode",
          "Godey town",
          "Kelafo",
          "Mustahil"
        ]
      },
      {
        "code": "ZN-SM-DL",
        "nameEn": "Dollo",
        "woredas": [
          "Bokh",
          "Danod",
          "Daratole",
          "Galadi",
          "Galhamur",
          "Lehel-Yucub",
          "Warder"
        ]
      },
      {
        "code": "ZN-SM-AF",
        "nameEn": "Afder",
        "woredas": [
          "Barey",
          "Charati",
          "Dolobay",
          "Elkare /Serer",
          "God-God",
          "Hargele",
          "Kohle /Qoxle",
          "Raso",
          "West Imi"
        ]
      },
      {
        "code": "ZN-SM-LB",
        "nameEn": "Liban",
        "woredas": [
          "Bokolmayo",
          "Deka Suftu",
          "Dolo Ado",
          "Filtu",
          "Goro Baqaqsa",
          "Guradamole",
          "Quarsadula"
        ]
      },
      {
        "code": "ZN-SM-NG",
        "nameEn": "Nogob",
        "woredas": [
          "Ayun",
          "Dihun",
          "Elwayne",
          "Garbo",
          "Hararey",
          "Horshagah",
          "Sagag"
        ]
      },
      {
        "code": "ZN-SM-DW",
        "nameEn": "Dhawa",
        "woredas": [
          "Hudet",
          "Moyale (SM)",
          "Mubarek",
          "Qada Duma"
        ]
      }
    ]
  },
  {
    "code": "ET-AF",
    "nameEn": "Afar",
    "nameOm": "Afaar",
    "nameAm": "አፋር",
    "zones": [
      {
        "code": "ZN-AF-Z1",
        "nameEn": "Awsi Rasu (Zone 1)",
        "woredas": [
          "Adar",
          "Afambo",
          "Asayita",
          "Asayita town",
          "Chifra",
          "Chifra town",
          "Dubti",
          "Dubti town",
          "Elidar",
          "Kori",
          "Mile",
          "Mile town",
          "Samera Logiya town"
        ]
      },
      {
        "code": "ZN-AF-Z2",
        "nameEn": "Kilbati Rasu (Zone 2)",
        "woredas": [
          "Abaala",
          "Abaala town",
          "Afdera",
          "Berahile",
          "Bidu",
          "Dalol",
          "Erebti",
          "Kunneba",
          "Megale",
          "Wasama"
        ]
      },
      {
        "code": "ZN-AF-Z3",
        "nameEn": "Gabi Rasu (Zone 3)",
        "woredas": [
          "Abida",
          "Amibara",
          "Arguba",
          "Awash Fantale",
          "Awash town",
          "Borimodaytu",
          "Dulecha",
          "Gala'alu",
          "Gewane",
          "Hanruka",
          "Werer"
        ]
      },
      {
        "code": "ZN-AF-Z4",
        "nameEn": "Fanti Rasu (Zone 4)",
        "woredas": [
          "Awra (AF)",
          "Euwa",
          "Gulina",
          "Mabay",
          "Teru",
          "Yalo"
        ]
      },
      {
        "code": "ZN-AF-Z5",
        "nameEn": "Hari Rasu (Zone 5)",
        "woredas": [
          "Dalefage",
          "Dawe",
          "Hadelela",
          "Samurobi",
          "Telalek"
        ]
      },
      {
        "code": "ZN-AF-Z6",
        "nameEn": "Mahi Rasu (Zone 6)",
        "woredas": [
          "Gerani",
          "Kilalu",
          "Sibaybi",
          "Yangudi"
        ]
      }
    ]
  },
  {
    "code": "ET-BG",
    "nameEn": "Benishangul-Gumuz",
    "nameOm": "Beenishaangul Gumuz",
    "nameAm": "ቤኒሻንጉል ጉሙዝ",
    "zones": [
      {
        "code": "ZN-BG-MT",
        "nameEn": "Metekel",
        "woredas": [
          "Bulen",
          "Dangur",
          "Dibate",
          "Gilgel Beles town",
          "Guba",
          "Mandura",
          "Pawe",
          "Wembera"
        ]
      },
      {
        "code": "ZN-BG-AS",
        "nameEn": "Assosa",
        "woredas": [
          "Abrahmo",
          "Assosa town Admin",
          "Bambasi",
          "Bambasi town",
          "Bilidigilu",
          "Homosha",
          "Kurmuk",
          "Menge",
          "Sherkole",
          "Undulu",
          "Ura"
        ]
      },
      {
        "code": "ZN-BG-KM",
        "nameEn": "Kamashi",
        "woredas": [
          "Dembe",
          "Kamashi",
          "Kamashi town",
          "Mezniga",
          "Sedal",
          "Zayi"
        ]
      },
      {
        "code": "ZN-BG-MK",
        "nameEn": "Mao-Komo Special",
        "woredas": [
          "Mao-komo Special"
        ]
      }
    ]
  },
  {
    "code": "ET-GA",
    "nameEn": "Gambela",
    "nameOm": "Gaambeellaa",
    "nameAm": "ጋምቤላ",
    "zones": [
      {
        "code": "ZN-GM-NR",
        "nameEn": "Nuer",
        "woredas": [
          "Akobo",
          "Jikawo",
          "Lare",
          "Makuey",
          "Wantawo"
        ]
      },
      {
        "code": "ZN-GM-AN",
        "nameEn": "Anuak",
        "woredas": [
          "Abobo",
          "Dima (GM)",
          "Gambela National Park",
          "Gambela Zuria",
          "Gambela town",
          "Gog",
          "Jore"
        ]
      },
      {
        "code": "ZN-GM-MJ",
        "nameEn": "Majang",
        "woredas": [
          "Godere",
          "Mengesh"
        ]
      },
      {
        "code": "ZN-GM-IT",
        "nameEn": "Itang Special Zone",
        "woredas": [
          "Itang"
        ]
      }
    ]
  },
  {
    "code": "ET-HA",
    "nameEn": "Harari",
    "nameOm": "Hararii",
    "nameAm": "ሐረሪ",
    "zones": [
      {
        "code": "ZN-HR-CT",
        "nameEn": "Harari Urban",
        "woredas": [
          "Abadir",
          "Aboker",
          "Hakim",
          "Jinela",
          "Shenkor"
        ]
      },
      {
        "code": "ZN-HR-RL",
        "nameEn": "Harari Rural",
        "woredas": [
          "Amir Nur",
          "Dire Teyara",
          "Erer (HR)",
          "Sofi"
        ]
      }
    ]
  },
  {
    "code": "ET-AA",
    "nameEn": "Addis Ababa",
    "nameOm": "Finfinnee",
    "nameAm": "አዲስ አበባ",
    "zones": [
      {
        "code": "ZN-AA-ADD",
        "nameEn": "Addis Ketema Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      },
      {
        "code": "ZN-AA-AKA",
        "nameEn": "Akaki Kality Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      },
      {
        "code": "ZN-AA-ARA",
        "nameEn": "Arada Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      },
      {
        "code": "ZN-AA-BOL",
        "nameEn": "Bole Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      },
      {
        "code": "ZN-AA-GUL",
        "nameEn": "Gulele Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      },
      {
        "code": "ZN-AA-KIR",
        "nameEn": "Kirkos Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      },
      {
        "code": "ZN-AA-KOL",
        "nameEn": "Kolfe Keraniyo Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      },
      {
        "code": "ZN-AA-LEM",
        "nameEn": "Lemi Kura Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      },
      {
        "code": "ZN-AA-LID",
        "nameEn": "Lideta Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      },
      {
        "code": "ZN-AA-NIF",
        "nameEn": "Nifas Silk Lafto Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      },
      {
        "code": "ZN-AA-YEK",
        "nameEn": "Yeka Sub City",
        "woredas": [
          "Woreda 01",
          "Woreda 02",
          "Woreda 03",
          "Woreda 04",
          "Woreda 05",
          "Woreda 06",
          "Woreda 07",
          "Woreda 08",
          "Woreda 09",
          "Woreda 10"
        ]
      }
    ]
  },
  {
    "code": "ET-DD",
    "nameEn": "Dire Dawa",
    "nameOm": "Dirree Dhawaa",
    "nameAm": "ድሬዳዋ",
    "zones": [
      {
        "code": "ZN-DD-UR",
        "nameEn": "Dire Dawa Urban",
        "woredas": [
          "Addis Ketema (DD)",
          "Dechatu",
          "Gende Kore",
          "Hafat Issa",
          "Kazira",
          "Legehare",
          "Malka Jabti /M.Jebdu",
          "Police Maret",
          "Sabian"
        ]
      },
      {
        "code": "ZN-DD-RL",
        "nameEn": "Dire Dawa Rural",
        "woredas": [
          "Aseliso",
          "Biyoawale",
          "Jeldessa",
          "Wahil"
        ]
      }
    ]
  }
];
