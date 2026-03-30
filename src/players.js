// IPL team metadata
export const IPL_TEAMS = {
  CSK:  { name: "Chennai Super Kings",         short: "CSK",  color: "#f9cd05", bg: "#1a1a00", accent: "#f9cd05" },
  DC:   { name: "Delhi Capitals",              short: "DC",   color: "#4299e1", bg: "#0d1b2e", accent: "#ef4444" },
  GT:   { name: "Gujarat Titans",              short: "GT",   color: "#1cc8c8", bg: "#0d2020", accent: "#1cc8c8" },
  KKR:  { name: "Kolkata Knight Riders",       short: "KKR",  color: "#a855f7", bg: "#1a0d2e", accent: "#f5a623" },
  LSG:  { name: "Lucknow Super Giants",        short: "LSG",  color: "#00d4aa", bg: "#0d1f1a", accent: "#00d4aa" },
  MI:   { name: "Mumbai Indians",              short: "MI",   color: "#4299e1", bg: "#0d1a2e", accent: "#f9cd05" },
  PBKS: { name: "Punjab Kings",                short: "PBKS", color: "#ef4444", bg: "#2e0d0d", accent: "#ef4444" },
  RR:   { name: "Rajasthan Royals",            short: "RR",   color: "#ec4899", bg: "#2e0d1f", accent: "#ec4899" },
  RCB:  { name: "Royal Challengers Bengaluru", short: "RCB",  color: "#ef4444", bg: "#2e0d0d", accent: "#f5a623" },
  SRH:  { name: "Sunrisers Hyderabad",         short: "SRH",  color: "#f97316", bg: "#2e1a0d", accent: "#f97316" },
};

export const players = [
  // ── CSK ──────────────────────────────────────────────────────
  { id: 1,   name: "MS Dhoni",             role: "WK",   team: "CSK",  drafted: false },
  { id: 2,   name: "Ruturaj Gaikwad",      role: "BAT",  team: "CSK",  drafted: false },
  { id: 3,   name: "Sanju Samson",         role: "WK",   team: "CSK",  drafted: false },
  { id: 4,   name: "Ayush Mhatre",         role: "BAT",  team: "CSK",  drafted: false },
  { id: 5,   name: "Dewald Brewis",        role: "BAT",  team: "CSK",  drafted: false },
  { id: 6,   name: "Shivam Dube",          role: "ALR",  team: "CSK",  drafted: false },
  { id: 7,   name: "Urvil Patel",          role: "WK",   team: "CSK",  drafted: false }, // WK-bat
  { id: 8,   name: "Noor Ahmad",           role: "BOWL", team: "CSK",  drafted: false },
  { id: 9,   name: "Nathan Ellis",         role: "BOWL", team: "CSK",  drafted: false },
  { id: 10,  name: "Shreyas Gopal",        role: "BOWL", team: "CSK",  drafted: false }, // leg-spin bowler
  { id: 11,  name: "Khaleel Ahmed",        role: "BOWL", team: "CSK",  drafted: false },
  { id: 12,  name: "Ramakrishna Ghosh",    role: "ALR", team: "CSK",  drafted: false },
  { id: 13,  name: "Mukesh Choudhary",     role: "BOWL", team: "CSK",  drafted: false },
  { id: 14,  name: "Jamie Overton",        role: "ALR",  team: "CSK",  drafted: false }, // pace ALR
  { id: 15,  name: "Gurjapneet Singh",     role: "BOWL", team: "CSK",  drafted: false },
  { id: 16,  name: "Anshul Kamboj",        role: "BOWL", team: "CSK",  drafted: false },
  { id: 17,  name: "Prashant Veer",        role: "ALR", team: "CSK",  drafted: false }, // bowler
  { id: 18,  name: "Kartik Sharma",        role: "WK",  team: "CSK",  drafted: false },
  { id: 19,  name: "Rahul Chahar",         role: "BOWL", team: "CSK",  drafted: false },
  { id: 20,  name: "Akeal Hosein",         role: "BOWL",  team: "CSK",  drafted: false }, // spin ALR
  { id: 21,  name: "Matt Henry",           role: "BOWL", team: "CSK",  drafted: false },
  { id: 22,  name: "Matthew Short",        role: "ALR",  team: "CSK",  drafted: false }, // hits + off-spin
  { id: 23,  name: "Sarfaraz Khan",        role: "BAT",  team: "CSK",  drafted: false },
  { id: 24,  name: "Zak Foulkes",          role: "BOWL", team: "CSK",  drafted: false },
  { id: 25,  name: "Aman Khan",            role: "ALR", team: "CSK",  drafted: false }, // bowler

  // ── DC ───────────────────────────────────────────────────────
  { id: 26,  name: "Nitish Rana",          role: "BAT",  team: "DC",   drafted: false },
  { id: 27,  name: "Abishek Porel",        role: "WK",   team: "DC",   drafted: false }, // WK
  { id: 28,  name: "Ajay Mandal",          role: "ALR",  team: "DC",   drafted: false },
  { id: 29,  name: "Ashutosh Sharma",      role: "BAT",  team: "DC",   drafted: false },
  { id: 30,  name: "Axar Patel",           role: "ALR",  team: "DC",   drafted: false },
  { id: 31,  name: "Dushmantha Chameera",  role: "BOWL", team: "DC",   drafted: false },
  { id: 32,  name: "Karun Nair",           role: "BAT",  team: "DC",   drafted: false },
  { id: 33,  name: "KL Rahul",             role: "WK",   team: "DC",   drafted: false }, // WK
  { id: 34,  name: "Kuldeep Yadav",        role: "BOWL", team: "DC",   drafted: false },
  { id: 35,  name: "Madhav Tiwari",        role: "BOWL", team: "DC",   drafted: false }, // bowler
  { id: 36,  name: "Mitchell Starc",       role: "BOWL", team: "DC",   drafted: false },
  { id: 37,  name: "Sameer Rizvi",         role: "BAT",  team: "DC",   drafted: false },
  { id: 38,  name: "T Natarajan",          role: "BOWL", team: "DC",   drafted: false },
  { id: 39,  name: "Tripurana Vijay",      role: "BOWL",  team: "DC",   drafted: false },
  { id: 40,  name: "Tristan Stubbs",       role: "WK",  team: "DC",   drafted: false },
  { id: 41,  name: "Vipraj Nigam",         role: "ALR",  team: "DC",   drafted: false },
  { id: 42,  name: "Mukesh Kumar",         role: "BOWL", team: "DC",   drafted: false },
  { id: 43,  name: "Auqib Nabi Dar",       role: "BOWL", team: "DC",   drafted: false },
  { id: 44,  name: "Pathum Nissanka",      role: "BAT",  team: "DC",   drafted: false },
  { id: 45,  name: "David Miller",         role: "BAT",  team: "DC",   drafted: false },
  { id: 46,  name: "Ben Duckett",          role: "WK",  team: "DC",   drafted: false },
  { id: 47,  name: "Lungi Ngidi",          role: "BOWL", team: "DC",   drafted: false },
  { id: 48,  name: "Kyle Jamieson",        role: "BOWL",  team: "DC",   drafted: false }, // pace ALR
  { id: 49,  name: "Prithvi Shaw",         role: "BAT",  team: "DC",   drafted: false },
  { id: 50,  name: "Sahil Parikh",         role: "BAT", team: "DC",   drafted: false }, // bowler

  // ── GT ───────────────────────────────────────────────────────
  { id: 51,  name: "Shubman Gill",         role: "BAT",  team: "GT",   drafted: false },
  { id: 52,  name: "Rashid Khan",          role: "ALR", team: "GT",   drafted: false },
  { id: 53,  name: "Jos Buttler",          role: "WK",   team: "GT",   drafted: false }, // WK
  { id: 54,  name: "B Sai Sudharsan",      role: "BAT",  team: "GT",   drafted: false },
  { id: 55,  name: "Kagiso Rabada",        role: "BOWL", team: "GT",   drafted: false },
  { id: 56,  name: "Mohammed Siraj",       role: "BOWL", team: "GT",   drafted: false },
  { id: 57,  name: "Washington Sundar",    role: "ALR",  team: "GT",   drafted: false },
  { id: 58,  name: "Rahul Tewatia",        role: "BAT",  team: "GT",   drafted: false },
  { id: 59,  name: "Prasidh Krishna",      role: "BOWL", team: "GT",   drafted: false },
  { id: 60,  name: "R Sai Kishore",        role: "BOWL", team: "GT",   drafted: false },
  { id: 61,  name: "Glenn Phillips",       role: "ALR",  team: "GT",   drafted: false }, // bats + off-spin
  { id: 62,  name: "Jayant Yadav",         role: "BOWL",  team: "GT",   drafted: false },
  { id: 63,  name: "Gurnoor Brar",         role: "BOWL", team: "GT",   drafted: false },
  { id: 64,  name: "Nishant Sindhu",       role: "ALR",  team: "GT",   drafted: false }, // ALR
  { id: 65,  name: "Arshad Khan",          role: "ALR", team: "GT",   drafted: false },
  { id: 66,  name: "Ishant Sharma",        role: "BOWL", team: "GT",   drafted: false },
  { id: 67,  name: "M Shahrukh Khan",      role: "BAT",  team: "GT",   drafted: false },
  { id: 68,  name: "Kumar Kushagra",       role: "WK",   team: "GT",   drafted: false },
  { id: 69,  name: "Manav Suthar",         role: "ALR", team: "GT",   drafted: false }, // off-spin bowler
  { id: 70,  name: "Anuj Rawat",           role: "WK",   team: "GT",   drafted: false },
  { id: 71,  name: "Jason Holder",         role: "ALR",  team: "GT",   drafted: false },
  { id: 72,  name: "Tom Banton",           role: "WK",   team: "GT",   drafted: false }, // WK-bat
  { id: 73,  name: "Ashok Sharma",         role: "BOWL", team: "GT",   drafted: false }, // bowler
  { id: 74,  name: "Luke Wood",            role: "BOWL", team: "GT",   drafted: false },
  { id: 75,  name: "Prithvi Raj",          role: "BOWL",  team: "GT",   drafted: false },

  // ── KKR ──────────────────────────────────────────────────────
  { id: 76,  name: "Sunil Narine",         role: "ALR",  team: "KKR",  drafted: false },
  { id: 77,  name: "Varun Chakravarthy",   role: "BOWL", team: "KKR",  drafted: false },
  { id: 78,  name: "Rinku Singh",          role: "BAT",  team: "KKR",  drafted: false },
  { id: 79,  name: "Harshit Rana",         role: "BOWL", team: "KKR",  drafted: false },
  { id: 80,  name: "Vaibhav Arora",        role: "BOWL", team: "KKR",  drafted: false },
  { id: 81,  name: "Angkrish Raghuvanshi", role: "WK",   team: "KKR",  drafted: false }, // wicket-keeper
  { id: 82,  name: "Ramandeep Singh",      role: "ALR",  team: "KKR",  drafted: false }, // ALR
  { id: 83,  name: "Rovman Powell",        role: "BAT",  team: "KKR",  drafted: false },
  { id: 84,  name: "Ajinkya Rahane",       role: "BAT",  team: "KKR",  drafted: false },
  { id: 85,  name: "Anukul Roy",           role: "ALR",  team: "KKR",  drafted: false },
  { id: 86,  name: "Manish Pandey",        role: "BAT",  team: "KKR",  drafted: false },
  { id: 87,  name: "Umran Malik",          role: "BOWL", team: "KKR",  drafted: false },
  { id: 88,  name: "Cameron Green",        role: "ALR",  team: "KKR",  drafted: false },
  { id: 89,  name: "Matheesha Pathirana",  role: "BOWL", team: "KKR",  drafted: false },
  { id: 90,  name: "Tejasvi Dahiya",        role: "WK", team: "KKR",  drafted: false },
  { id: 91,  name: "Finn Allen",           role: "WK",   team: "KKR",  drafted: false }, // WK-bat
  { id: 92,  name: "Rachin Ravindra",      role: "ALR",  team: "KKR",  drafted: false },
  { id: 93,  name: "Tim Seifert",          role: "WK",   team: "KKR",  drafted: false },
  { id: 94,  name: "Akash Deep",           role: "BOWL", team: "KKR",  drafted: false },
  { id: 95,  name: "Rahul Tripathi",       role: "BAT",  team: "KKR",  drafted: false },
  { id: 96,  name: "Prashant Solanki",     role: "BOWL",  team: "KKR",  drafted: false }, // spin ALR
  { id: 97,  name: "Kartik Tyagi",         role: "BOWL", team: "KKR",  drafted: false },
  { id: 98,  name: "Sarthak Ranjan",       role: "BAT",   team: "KKR",  drafted: false }, // WK
  { id: 99,  name: "Daksh Kamra",          role: "ALR", team: "KKR",  drafted: false },

  // ── LSG ──────────────────────────────────────────────────────
  { id: 100, name: "Rishabh Pant",         role: "WK",   team: "LSG",  drafted: false },
  { id: 101, name: "Nicholas Pooran",      role: "WK",   team: "LSG",  drafted: false },
  { id: 102, name: "Mitchell Marsh",       role: "BAT",  team: "LSG",  drafted: false },
  { id: 103, name: "Avesh Khan",           role: "BOWL", team: "LSG",  drafted: false },
  { id: 104, name: "Mayank Yadav",         role: "BOWL", team: "LSG",  drafted: false },
  { id: 105, name: "Mohsin Khan",          role: "BOWL", team: "LSG",  drafted: false }, // ← FIXED: bowler
  { id: 106, name: "Aiden Markram",        role: "ALR",  team: "LSG",  drafted: false }, // ALR
  { id: 107, name: "Abdul Samad",          role: "BAT",  team: "LSG",  drafted: false },
  { id: 108, name: "Ayush Badoni",         role: "BAT",  team: "LSG",  drafted: false },
  { id: 109, name: "Arshin Kulkarni",      role: "BAT",  team: "LSG",  drafted: false }, // ALR
  { id: 110, name: "Matthew Breetzke",     role: "WK",  team: "LSG",  drafted: false }, // batter (not WK in IPL)
  { id: 111, name: "Shahbaz Ahmed",        role: "ALR",  team: "LSG",  drafted: false },
  { id: 112, name: "Manimaran Siddharth",  role: "BOWL", team: "LSG",  drafted: false },
  { id: 113, name: "Digvesh Rathi",        role: "BOWL", team: "LSG",  drafted: false },
  { id: 114, name: "Himmat Singh",         role: "BAT",  team: "LSG",  drafted: false },
  { id: 115, name: "Prince Yadav",         role: "BOWL", team: "LSG",  drafted: false }, // bowler
  { id: 116, name: "Akash Singh",          role: "BOWL", team: "LSG",  drafted: false },
  { id: 117, name: "Mohammed Shami",       role: "BOWL", team: "LSG",  drafted: false },
  { id: 118, name: "Arjun Tendulkar",      role: "BOWL",  team: "LSG",  drafted: false }, // pace ALR
  { id: 119, name: "Josh Inglis",          role: "WK",   team: "LSG",  drafted: false },
  { id: 120, name: "Mukul Choudhary",      role: "WK", team: "LSG",  drafted: false },
  { id: 121, name: "Akshat Raghuwanshi",   role: "BAT",  team: "LSG",  drafted: false }, // batter
  { id: 122, name: "Wanindu Hasaranga",    role: "ALR",  team: "LSG",  drafted: false },
  { id: 123, name: "Anrich Nortje",        role: "BOWL", team: "LSG",  drafted: false },
  { id: 124, name: "Naman Tiwari",         role: "BOWL", team: "LSG",  drafted: false },

  // ── MI ───────────────────────────────────────────────────────
  { id: 125, name: "Rohit Sharma",         role: "BAT",  team: "MI",   drafted: false },
  { id: 126, name: "Hardik Pandya",        role: "ALR",  team: "MI",   drafted: false },
  { id: 127, name: "Jasprit Bumrah",       role: "BOWL", team: "MI",   drafted: false },
  { id: 128, name: "Suryakumar Yadav",     role: "BAT",  team: "MI",   drafted: false },
  { id: 129, name: "Tilak Varma",          role: "BAT",  team: "MI",   drafted: false },
  { id: 130, name: "Trent Boult",          role: "BOWL", team: "MI",   drafted: false },
  { id: 131, name: "Ryan Rickelton",       role: "WK",   team: "MI",   drafted: false },
  { id: 132, name: "Will Jacks",           role: "ALR",  team: "MI",   drafted: false }, // ALR
  { id: 133, name: "Deepak Chahar",        role: "BOWL", team: "MI",   drafted: false },
  { id: 134, name: "Naman Dhir",           role: "ALR",  team: "MI",   drafted: false }, // ALR
  { id: 135, name: "Robin Minz",           role: "WK",   team: "MI",   drafted: false }, // WK
  { id: 136, name: "Raj Bawa",             role: "ALR",  team: "MI",   drafted: false },
  { id: 137, name: "Raghu Sharma",         role: "BOWL", team: "MI",   drafted: false },
  { id: 138, name: "Ashwani Kumar",        role: "BOWL", team: "MI",   drafted: false },
  { id: 139, name: "AM Ghazanfar",         role: "BOWL", team: "MI",   drafted: false },
  { id: 140, name: "Corbin Bosch",         role: "ALR",  team: "MI",   drafted: false },
  { id: 141, name: "Mitchell Santner",     role: "ALR",  team: "MI",   drafted: false },
  { id: 142, name: "Shardul Thakur",       role: "ALR",  team: "MI",   drafted: false }, // ALR
  { id: 143, name: "Sherfane Rutherford",  role: "BAT",  team: "MI",   drafted: false }, // ALR
  { id: 144, name: "Mayank Markande",      role: "BOWL", team: "MI",   drafted: false },
  { id: 145, name: "Quinton de Kock",      role: "WK",   team: "MI",   drafted: false },
  { id: 146, name: "Atharva Ankolekar",    role: "ALR",  team: "MI",   drafted: false }, // spin ALR
  { id: 147, name: "Mohammad Izhar",       role: "BOWL", team: "MI",   drafted: false },
  { id: 148, name: "Danish Malewar",       role: "BAT", team: "MI",   drafted: false },
  { id: 149, name: "Mayank Rawat",         role: "ALR",   team: "MI",   drafted: false }, // WK

  // ── PBKS ─────────────────────────────────────────────────────
  { id: 150, name: "Shreyas Iyer",         role: "BAT",  team: "PBKS", drafted: false },
  { id: 151, name: "Arshdeep Singh",       role: "BOWL", team: "PBKS", drafted: false },
  { id: 152, name: "Yuzvendra Chahal",     role: "BOWL", team: "PBKS", drafted: false },
  { id: 153, name: "Marco Jansen",         role: "ALR",  team: "PBKS", drafted: false }, // pace ALR
  { id: 154, name: "Shashank Singh",       role: "BAT",  team: "PBKS", drafted: false },
  { id: 155, name: "Prabhsimran Singh",    role: "WK",   team: "PBKS", drafted: false },
  { id: 156, name: "Marcus Stoinis",       role: "ALR",  team: "PBKS", drafted: false },
  { id: 157, name: "Lockie Ferguson",      role: "BOWL", team: "PBKS", drafted: false },
  { id: 158, name: "Musheer Khan",         role: "ALR",  team: "PBKS", drafted: false },
  { id: 159, name: "Nehal Wadhera",        role: "BAT",  team: "PBKS", drafted: false },
  { id: 160, name: "Priyansh Arya",        role: "BAT",  team: "PBKS", drafted: false },
  { id: 161, name: "Harnoor Singh Pannu",  role: "BAT",  team: "PBKS", drafted: false },
  { id: 162, name: "Harpreet Brar",        role: "ALR",  team: "PBKS", drafted: false }, // spin ALR
  { id: 163, name: "Azmatullah Omarzai",   role: "ALR",  team: "PBKS", drafted: false }, // pace ALR
  { id: 164, name: "Mitch Owen",           role: "BAT",  team: "PBKS", drafted: false },
  { id: 165, name: "Xavier Bartlett",      role: "BOWL", team: "PBKS", drafted: false },
  { id: 166, name: "Vyshak Vijaykumar",    role: "BOWL", team: "PBKS", drafted: false },
  { id: 167, name: "Yash Thakur",          role: "BOWL", team: "PBKS", drafted: false },
  { id: 168, name: "Suryansh Shedge",      role: "ALR",  team: "PBKS", drafted: false }, // ALR
  { id: 169, name: "Vishnu Vinod",         role: "WK",   team: "PBKS", drafted: false },
  { id: 170, name: "Pyla Avinash",         role: "BAT", team: "PBKS", drafted: false }, // bowler
  { id: 171, name: "Ben Dwarshuis",        role: "BOWL", team: "PBKS", drafted: false },
  { id: 172, name: "Cooper Connolly",      role: "ALR",  team: "PBKS", drafted: false },
  { id: 173, name: "Vishal Nishad",        role: "BOWL", team: "PBKS", drafted: false }, // bowler
  { id: 174, name: "Pravin Dubey",         role: "BOWL", team: "PBKS", drafted: false },

  // ── RR ───────────────────────────────────────────────────────
  { id: 175, name: "Yashasvi Jaiswal",     role: "BAT",  team: "RR",   drafted: false },
  { id: 176, name: "Riyan Parag",          role: "ALR",  team: "RR",   drafted: false },
  { id: 177, name: "Jofra Archer",         role: "BOWL", team: "RR",   drafted: false },
  { id: 178, name: "Vaibhav Suryavanshi",  role: "BAT",  team: "RR",   drafted: false, apiName: "Vaibhav Sooryavanshi" },
  { id: 179, name: "Dhruv Jurel",          role: "WK",   team: "RR",   drafted: false },
  { id: 180, name: "Sam Curran",           role: "ALR",  team: "RR",   drafted: false },
  { id: 181, name: "Ravindra Jadeja",      role: "ALR",  team: "RR",   drafted: false },
  { id: 182, name: "Donovan Ferreira",     role: "BAT",  team: "RR",   drafted: false },
  { id: 183, name: "Shimron Hetmyer",      role: "BAT",  team: "RR",   drafted: false },
  { id: 184, name: "Shubham Dubey",        role: "BAT",  team: "RR",   drafted: false }, // ALR
  { id: 185, name: "Kwena Maphaka",        role: "BOWL", team: "RR",   drafted: false }, // pace bowler
  { id: 186, name: "Nandre Burger",        role: "BOWL", team: "RR",   drafted: false },
  { id: 187, name: "Lhuan-Dre Pretorius",  role: "WK",  team: "RR",   drafted: false }, // pace ALR
  { id: 188, name: "Sandeep Sharma",       role: "BOWL", team: "RR",   drafted: false },
  { id: 189, name: "Tushar Deshpande",     role: "BOWL", team: "RR",   drafted: false },
  { id: 190, name: "Yudhvir Singh Charak", role: "ALR", team: "RR",   drafted: false },
  { id: 191, name: "Ravi Bishnoi",         role: "BOWL", team: "RR",   drafted: false },
  { id: 192, name: "Adam Milne",           role: "BOWL", team: "RR",   drafted: false },
  { id: 193, name: "Ravi Singh",           role: "BAT", team: "RR",   drafted: false },
  { id: 194, name: "Sushant Mishra",       role: "BOWL", team: "RR",   drafted: false },
  { id: 195, name: "Kuldeep Sen",          role: "BOWL", team: "RR",   drafted: false },
  { id: 196, name: "Vignesh Puthur",       role: "BOWL", team: "RR",   drafted: false }, // bowler
  { id: 197, name: "Yash Punja",           role: "BOWL",  team: "RR",   drafted: false },
  { id: 198, name: "Aman Rao",             role: "BAT",  team: "RR",   drafted: false },
  { id: 199, name: "Brijesh Sharma",       role: "BOWL", team: "RR",   drafted: false },

  // ── RCB ──────────────────────────────────────────────────────
  { id: 200, name: "Virat Kohli",          role: "BAT",  team: "RCB",  drafted: false },
  { id: 201, name: "Phil Salt",            role: "WK",   team: "RCB",  drafted: false }, // WK
  { id: 202, name: "Rajat Patidar",        role: "BAT",  team: "RCB",  drafted: false },
  { id: 203, name: "Devdutt Padikkal",     role: "BAT",  team: "RCB",  drafted: false },
  { id: 204, name: "Tim David",            role: "BAT",  team: "RCB",  drafted: false },
  { id: 205, name: "Krunal Pandya",        role: "ALR",  team: "RCB",  drafted: false },
  { id: 206, name: "Jitesh Sharma",        role: "WK",   team: "RCB",  drafted: false },
  { id: 207, name: "Romario Shepherd",     role: "ALR",  team: "RCB",  drafted: false },
  { id: 208, name: "Josh Hazlewood",       role: "BOWL", team: "RCB",  drafted: false },
  { id: 209, name: "Bhuvneshwar Kumar",    role: "BOWL", team: "RCB",  drafted: false },
  { id: 210, name: "Yash Dayal",           role: "BOWL", team: "RCB",  drafted: false },
  { id: 211, name: "Jacob Bethell",        role: "ALR",  team: "RCB",  drafted: false },
  { id: 212, name: "Nuwan Thushara",       role: "BOWL", team: "RCB",  drafted: false },
  { id: 213, name: "Rasikh Dar",           role: "BOWL", team: "RCB",  drafted: false },
  { id: 214, name: "Suyash Sharma",        role: "BOWL", team: "RCB",  drafted: false },
  { id: 215, name: "Abhinandan Singh",     role: "BOWL", team: "RCB",  drafted: false },
  { id: 216, name: "Swapnil Singh",        role: "ALR",  team: "RCB",  drafted: false }, // spin ALR
  { id: 217, name: "Venkatesh Iyer",       role: "ALR",  team: "RCB",  drafted: false },
  { id: 218, name: "Mangesh Yadav",        role: "BOWL", team: "RCB",  drafted: false },
  { id: 219, name: "Jacob Duffy",          role: "BOWL", team: "RCB",  drafted: false },
  { id: 220, name: "Jordan Cox",           role: "WK",   team: "RCB",  drafted: false }, // WK
  { id: 221, name: "Satvik Deswal",        role: "BOWL",   team: "RCB",  drafted: false },
  { id: 222, name: "Vicky Ostwal",         role: "BOWL", team: "RCB",  drafted: false },
  { id: 223, name: "Vihaan Malhotra",      role: "BAT", team: "RCB",  drafted: false },
  { id: 224, name: "Kanishk Chouhan",      role: "ALR",  team: "RCB",  drafted: false },

  // ── SRH ──────────────────────────────────────────────────────
  { id: 225, name: "Pat Cummins",          role: "ALR",  team: "SRH",  drafted: false }, // pace ALR
  { id: 226, name: "Travis Head",          role: "BAT",  team: "SRH",  drafted: false },
  { id: 227, name: "Heinrich Klaasen",     role: "WK",   team: "SRH",  drafted: false },
  { id: 228, name: "Abhishek Sharma",      role: "ALR",  team: "SRH",  drafted: false }, // ALR
  { id: 229, name: "Nitish Kumar Reddy",   role: "ALR",  team: "SRH",  drafted: false }, // ALR
  { id: 230, name: "Ishan Kishan",         role: "WK",   team: "SRH",  drafted: false },
  { id: 231, name: "Harshal Patel",        role: "BOWL", team: "SRH",  drafted: false },
  { id: 232, name: "Brydon Carse",         role: "ALR",  team: "SRH",  drafted: false }, // pace ALR
  { id: 233, name: "Kamindu Mendis",       role: "ALR",  team: "SRH",  drafted: false },
  { id: 234, name: "Harsh Dubey",          role: "ALR", team: "SRH",  drafted: false },
  { id: 235, name: "Jaydev Unadkat",       role: "BOWL", team: "SRH",  drafted: false },
  { id: 236, name: "R Smaran",             role: "BAT",  team: "SRH",  drafted: false }, // batter
  { id: 237, name: "Aniket Verma",         role: "BAT",  team: "SRH",  drafted: false }, // batter
  { id: 238, name: "Eshan Malinga",        role: "BOWL", team: "SRH",  drafted: false },
  { id: 239, name: "Zeeshan Ansari",       role: "BOWL", team: "SRH",  drafted: false },
  { id: 240, name: "Liam Livingstone",     role: "ALR",  team: "SRH",  drafted: false }, // ALR
  { id: 241, name: "Jack Edwards",         role: "ALR",  team: "SRH",  drafted: false }, // ALR
  { id: 242, name: "Salil Arora",          role: "WK", team: "SRH",  drafted: false }, // bowler
  { id: 243, name: "Shivam Mavi",          role: "BOWL", team: "SRH",  drafted: false },
  { id: 244, name: "Shivang Kumar",        role: "ALR", team: "SRH",  drafted: false },
  { id: 245, name: "Krains Fuletra",       role: "ALR",  team: "SRH",  drafted: false },
  { id: 246, name: "Praful Hinge",         role: "BOWL", team: "SRH",  drafted: false },
  { id: 247, name: "Amit Kumar",           role: "BAT", team: "SRH",  drafted: false },
  { id: 248, name: "Onkar Tarmale",        role: "BOWL", team: "SRH",  drafted: false },
  { id: 249, name: "Sakib Hussain",        role: "BOWL", team: "SRH",  drafted: false },
];
