// HB9VQQ: country (DXCC entity) of a callsign, for the info box of a spot. Longest prefix wins.
// Prefix table made from @ham2k/lib-dxcc-data 1.1.1, with additions. Its license:
//
// Copyright © 2023-2026 Sebastian Delmont <sd@ham2k.com>
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice (including the next paragraph) shall be included in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
const DXCC_PREFIXES = `
Afghanistan: T6 YA
Agalega and Saint Brandon Is.: 3B6 3B7
Alaska: AL KL NL WL
Albania: ZA
Algeria: 7R 7T 7U 7V 7W 7X 7Y
American Samoa: KH8
Andaman and Nicobar Is.: VU4
Andorra: C3
Angola: D2 D3
Anguilla: VP2E
Annobón: 3C0
Antarctica: CE9 KC4
Antigua and Barbuda: V2
Argentina: AY AZ L2 L3 L4 L5 L6 L7 L8 L9 LO LP LQ LR LS LT LU LV LW
Armenia: EK
Aruba: P4
Ascension I.: ZD8
Asiatic Russia: UA0 UA8 UA9 UB0 UB8 UB9 UC0 UC8 UC9 UD0 UD8 UD9 UE0 UE8 UE9 UF0 UF8 UF9 UG0 UG8 UG9 UH0 UH8 UH9 UI0 UI8 UI9
Australia: AX VH VI VJ VK VL VM VN VZ
Austria: 4U1V OE
Aves I.: YV0
Azerbaijan: 4J 4K
Azores: CQ2 CQ8 CR2 CR8 CS2 CS8 CU
Bahamas: C6
Bahrain: A9
Balearic Is.: EA6 EB6 EC6 ED6 EE6 EF6 EG6 EH6
Banaba I.: T33
Bangladesh: S2 S3
Barbados: 8P
Belarus: EU EV EW
Belgium: ON OO OP OQ OR OS OT
Belize: V3
Benin: TY
Bermuda: VP9
Bhutan: A5
Bolivia: CP
Bonaire: PJ4
Bosnia-Herzegovina: E7
Botswana: A2
Bouvet I. or Peter I I.: 3Y
Brazil: PP PQ PR PS PT PU PV PW PX PY ZV ZW ZX ZY ZZ
British Virgin Is.: VP2V
Brunei Darussalam: V8
Bulgaria: LZ
Burkina Faso: XT
Burundi: 9U
Cambodia: XU
Cameroon: TJ
Canada: CF CG CH CI CJ CK CY CZ VA VB VC VD VE VF VG VO VX VY XJ XK XL XM XN XO
Canary Is.: EA8 EB8 EC8 ED8 EE8 EF8 EG8 EH8
Cape Verde: D4
Cayman Is.: ZF
Central African Republic: TL
Central Kiribati: T31
Ceuta and Melilla: EA9 EB9 EC9 ED9 EE9 EF9 EG9 EH9
Chad: TT
Chagos Is.: VQ9
Chatham Is.: ZL7
Chile: 3G CA CB CC CD CE XQ XR
Chilean islands: CE0
China: B
Christmas I.: VK9X
Cocos (Keeling) Is.: VK9C
Cocos I.: TI9
Colombia: 5J 5K HJ HK
Comoros: D6
Congo-Brazzaville: TN
Cook Is.: E5
Corsica: TK
Costa Rica: TE TI
Crete: J49 SV9
Croatia: 9A
Cuba: CL CM CO T4
Curaçao: PJ2
Cyprus: 5B C4 H2 P3
Czech Republic: OK OL
Côte d'Ivoire: TU
D.P.R. of Korea: HM P5 P6 P7 P8 P9
DR of Congo-Kinshasa: 9Q 9R 9S 9T
Denmark: 5P 5Q OU OV OW OZ
Desecheo I.: KP5
Djibouti: J2
Dodecanese: J45 SV5
Dominica: J7
Dominican Republic: HI
East Malaysia: 9M6 9M8 9W6 9W8
Eastern Kiribati: T32
Ecuador: HC HD
Egypt: 6A 6B SS SU
El Salvador: HU YS
England: G GX M
Equatorial Guinea: 3C
Eritrea: E3
Estonia: ES
Eswatini: 3DA
Ethiopia: 9E 9F ET
European Russia: UA1 UA3 UA4 UA5 UA6 UA7 UB1 UB2 UB3 UB4 UB5 UB6 UB7 UC1 UC2 UC3 UC4 UC5 UC6 UC7 UD1 UD2 UD3 UD4 UD5 UD6 UD7 UE1 UE2 UE3 UE4 UE5 UE6 UE7 UF1 UF2 UF3 UF4 UF5 UF6 UF7 UG1 UG2 UG3 UG4 UG5 UG6 UG7 UH1 UH2 UH3 UH4 UH5 UH6 UH7 UI1 UI2 UI3 UI4 UI5 UI6 UI7
Falkland Is. or nearby islands: VP8
Faroe Is.: OY
Fernando de Noronha: PP0F PQ0F PR0F PS0F PT0F PU0F PV0F PW0F PX0F PY0F
Fiji: 3D2
Finland: OF OG OH OI OJ
France: F HW HX HY TH TM TP TQ TV
French Guiana: FY
French Pacific islands: TX
French Polynesia: FO
French Southern Territories: FT
French overseas territory: TO
Gabon: TR
Galápagos Is.: HC8 HD8
Georgia: 4L
Germany: DA DB DC DD DE DF DG DH DI DJ DK DL DM DN DO DP DQ DR
Ghana: 9G
Gibraltar: ZB2
Greece: J4 SV SW SX SY SZ
Greenland: OX XP
Grenada: J3
Guadeloupe: FG
Guam: KH2
Guantanamo Bay: KG4
Guatemala: TD TG
Guernsey: GP GU
Guinea: 3X
Guinea-Bissau: J5
Guyana: 8R
Haiti: HH
Hawaii: KH6 KH7
Honduras: HQ HR
Hong Kong: VR
Howland and Baker Is.: KH1
Hungary: HA HG
ITU Headquarters: 4U1I
Iceland: TF
India: 8T 8U 8V 8W 8X 8Y AT AU AV AW VT VU VV VW
Indonesia: 7A 7B 7C 7D 7E 7F 7G 7H 7I 8A 8B 8C 8D 8E 8F 8G 8H 8I YB YC YD YE YF YG YH
Iran: EP EQ
Iraq: HN YI
Ireland: EI EJ
Isle of Man: GD GT
Israel: 4X 4Z
Italy: I
Jamaica: 6Y
Jan Mayen: JX
Japan: 7J 7K 7L 7M 7N 8J 8K 8L 8M 8N JA JB JC JD JE JF JG JH JI JJ JK JL JM JN JO JP JQ JR JS
Jersey: GH GJ
Johnston Atoll: KH3
Jordan: JY
Juan de Nova and Europa Is.: E
Kaliningrad: RA2 UA2
Kazakhstan: UN UO UP UQ
Kenya: 5Y 5Z
Kermadec Is.: ZL8
Kiribati: T3
Kosovo: Z6
Kure Atoll: KH7K
Kuwait: 9K
Kyrgyzstan: EX
Lakshadweep: VU7
Laos: XW
Latvia: YL
Lebanon: OD
Lesotho: 7P
Liberia: 5L 5M 6Z A8 D5 EL
Libya: 5A
Liechtenstein: HB0 HE0
Lithuania: LY
Lord Howe I.: VK9L
Luxembourg: LX
Macao: XX9
Macquarie I. or Heard I.: VK0
Madagascar: 5R 5S
Madeira: CQ3 CQ9 CR3 CR9 CS3 CS9 CT3 CT9
Malawi: 7Q
Malaysia: 9M 9W
Maldives: 8Q
Mali: TZ
Malta: 9H
Mariana Is.: KH0
Marshall Is.: V7
Martinique: FM
Mauritania: 5T
Mauritius: 3B8
Mayotte: FH
Mellish Reef: VK9M
Mexico: 4A 4B 4C 6D 6E 6F 6G 6H 6I 6J XA XB XC XD XE XF XG XH XI
Micronesia: V6
Midway Atoll: KH4
Moldova: ER
Monaco: 3A
Mongolia: JT JU JV
Montenegro: 4O
Montserrat: VP2M
Morocco: 5C 5D 5E 5F 5G CN
Mozambique: C8 C9
Myanmar: XY XZ
Märket I.: OJ0
Namibia: V5
Nauru: C2
Navassa I.: KP1
Nepal: 9N
Netherlands: PA PB PC PD PE PF PG PH PI
New Caledonia: FK
New Zealand: ZK ZL ZM
New Zealand Subantarctic Is.: ZL9
Nicaragua: H6 H7 HT YN
Niger: 5U
Nigeria: 5N 5O
Niue: E6
Norfolk I.: VK9N
North Macedonia: Z3
Northern Ireland: GI GN
Norway: LA LB LC LD LE LF LG LH LI LJ LK LL LM LN
Ogasawara or Minami-Tori-shima: JD1
Oman: A4
Pakistan: AP AQ AR AS
Palau: T8
Palestine: E4
Palmyra and Jarvis Is.: KH5
Panama: H3 H8 H9 HO HP
Papua New Guinea: P2
Paraguay: ZP
Peru: 4T OA OB OC
Philippines: 4D 4E 4F 4G 4H 4I DU DV DW DX DY DZ
Pitcairn Is.: VP6
Poland: 3Z HF SN SO SP SQ SR
Portugal: CQ CR CS CT
Pratas I.: BV9P
Prince Edward and Marion Is.: ZS8
Puerto Rico: KP3 KP4
Qatar: A7
Revillagigedo Is.: XA4 XB4 XC4 XD4 XE4 XF4 XG4 XH4 XI4
Rodrigues I.: 3B9
Romania: YO YP YQ YR
Rwanda: 9X
Réunion: FR
Saba and Sint Eustatius: PJ5 PJ6
Sable I.: CY0
Saint Barthelemy: FJ
Saint Helena: ZD7
Saint Kitts and Nevis: V4
Saint Lucia: J6
Saint Martin: FS
Saint Paul I.: CY9
Saint Peter and Saint Paul Is: PP0S PQ0S PR0S PS0S PT0S PU0S PV0S PW0S PX0S PY0S
Saint Pierre and Miquelon: FP
Saint Vincent and the Grenadines: J8
Samoa: 5W
San Andrés or Malpelo: HK0
San Marino: T7
Sao Tome and Principe: S9
Sardinia: IM0 IS0
Saudi Arabia: 7Z 8Z HZ
Scarborough Reef: BS7
Scotland: GM GS
Senegal: 6V 6W
Serbia: YT YU
Seychelles: S7
Sierra Leone: 9L
Singapore: 9V S6
Sint Maarten: PJ7
Slovakia: OM
Slovenia: S5
Solomon Is.: H4
Somalia: 6O T5
South Africa: S8 ZR ZS ZT ZU
South Korea: 6K 6L 6M 6N D7 D8 D9 DS DT HL
South Shetland Is.: 4K1 HF0
South Sudan: Z8
Sovereign Military Order of Malta: 1A
Spain: AM AN AO EA EB EC ED EE EF EG EH
Spratly Is.: 1S
Sri Lanka: 4P 4Q 4R 4S
Sudan: ST
Suriname: PZ
Svalbard: JW
Sweden: 7S 8S SA SB SC SD SE SF SG SH SI SJ SK SL SM
Switzerland: HB HE
Syria: 6C YK
Taiwan: BU BV BW BX
Tajikistan: EY
Tanzania: 5H 5I
Temotu Province: H40
Thailand: E2 HS
The Gambia: C5
Timor-Leste: 4W
Togo: 5V
Tokelau: ZK3
Tonga: A3
Trindade and Martin Vaz: PP0T PQ0T PR0T PS0T PT0T PU0T PV0T PW0T PX0T PY0T
Trinidad and Tobago: 9Y 9Z
Tristan da Cunha and Gough Is.: ZD9
Tunisia: 3V
Turkey: TA TB TC YM
Turkmenistan: EZ
Turks and Caicos Is.: VP5
Tuvalu: T2
UK Sovereign Bases on Cyprus: ZC4
UN Headquarters: 4U1U
US Virgin Is.: KP2
Uganda: 5X
Ukraine: EM EN EO UR US UT UU UV UW UX UY UZ
United Arab Emirates: A6
United Kingdom: GB
United Nations: 4U
United States: AA AB AC AD AE AF AG AH AI AJ AK K N W
Uruguay: CV CW CX
Uzbekistan: UJ UK UL UM
Vanuatu: YJ
Vatican: HV
Venezuela: 4M YV YW YX YY
Viet Nam: 3W XV
Wake I.: KH9
Wales: GC GW
Wallis and Futuna Is.: FW
West Malaysia: 9M2 9M4
Western Kiribati: T30
Western Sahara: S0
Willis I.: VK9W
Yemen: 7O
Zambia: 9I 9J
Zimbabwe: Z2
Åland Is.: OH0`;
const _dxccOf = new Map(DXCC_PREFIXES.trim().split('\n').flatMap(line => {
  const [name, list] = line.split(': ');
  return list.split(' ').map(prefix => [prefix, name]);
}));
/** Name of the country, '' if it is not known or the station is at sea or in the air */
window.dxccName = function(call) {
  let c = window.callPrefix(call);     // dx-cluster.js
  if (!c || !/\d/.test(call)) return '';
  c = c.replace(/^(2|M)E(?=\d)/, 'G').replace(/^(2|M)(?=[A-Z]\d)/, 'G')        // MM0ABC, 2W0ABC: like GM, GW
    .replace(/^[ANW]H(?=\d)/, 'KH').replace(/^[NW]P(?=\d)/, 'KP')             // WH6, NP4: like KH6, KP4
    .replace(/^A[M-O](?=[689])/, 'EA');                                          // Balearic Is., Canary Is., Ceuta
  if (/^KG4([A-Z]|[A-Z]{3})$/.test(c)) return 'United States';                  // only KG4xx is Guantanamo Bay
  if (/^(R1FJ|RI1FJ)/.test(c)) return 'Franz Josef Land';
  if (/^RI1AN/.test(c)) return 'Antarctica';
  if (/^(R[A-Z]?|U[A-I])2[FK]/.test(c)) return 'Kaliningrad';
  if (/^(R[A-Z]?|U[A-I])\d/.test(c)) return window._spotterContinent(call) === 'AS' ? 'Asiatic Russia' : 'European Russia';
  for (let n = Math.min(5, c.length); n > 0; n--)
    if (_dxccOf.has(c.slice(0, n))) return _dxccOf.get(c.slice(0, n));
  return '';
};
