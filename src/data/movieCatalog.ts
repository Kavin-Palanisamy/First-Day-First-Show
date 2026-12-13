import type { MovieLanguage } from '../engine/auctionRules';

export interface CatalogSeedEntry {
  title: string;
  year: number;
  language: MovieLanguage;
  /** Optional hint to disambiguate TMDB search results */
  tmdbId?: number;
}

/**
 * Curated ~82-film multilingual catalog across Tamil, Hindi, Telugu, Malayalam,
 * Kannada, English, and Korean — mixing acclaimed classics, blockbusters, and
 * notorious box-office flops for high-stakes auction bluffing.
 */
export const CURATED_MOVIE_CATALOG: CatalogSeedEntry[] = [
  // Tamil (18 — classics, mass hits & famous flops)
  { title: 'Nayagan', year: 1987, language: 'Tamil' },
  { title: 'Anbe Sivam', year: 2003, language: 'Tamil' },
  { title: 'Vikram Vedha', year: 2017, language: 'Tamil' },
  { title: 'Vada Chennai', year: 2018, language: 'Tamil' },
  { title: 'Super Deluxe', year: 2019, language: 'Tamil' },
  { title: 'Kaithi', year: 2019, language: 'Tamil' },
  { title: 'Vikram', year: 2022, language: 'Tamil' },
  { title: 'Pariyerum Perumal', year: 2018, language: 'Tamil' },
  { title: '96', year: 2018, language: 'Tamil' },
  { title: 'Soorarai Pottru', year: 2020, language: 'Tamil' },
  { title: 'Baasha', year: 1995, language: 'Tamil' },
  { title: 'Thalapathi', year: 1991, language: 'Tamil' },
  { title: 'Iruvar', year: 1997, language: 'Tamil' },
  { title: 'Ratsasan', year: 2018, language: 'Tamil' },
  { title: 'Sarpatta Parambarai', year: 2021, language: 'Tamil' },
  { title: 'Maharaja', year: 2024, language: 'Tamil' },
  { title: 'Vivegam', year: 2017, language: 'Tamil' }, // famous flop
  { title: 'Indian 2', year: 2024, language: 'Tamil' }, // famous flop

  // Hindi (14 — acclaim & famous flops)
  { title: '3 Idiots', year: 2009, language: 'Hindi' },
  { title: 'Gangs of Wasseypur', year: 2012, language: 'Hindi' },
  { title: 'Tumbbad', year: 2018, language: 'Hindi' },
  { title: 'Andhadhun', year: 2018, language: 'Hindi' },
  { title: 'Swades', year: 2004, language: 'Hindi' },
  { title: 'Dangal', year: 2016, language: 'Hindi' },
  { title: 'Zindagi Na Milegi Dobara', year: 2011, language: 'Hindi' },
  { title: 'The Lunchbox', year: 2013, language: 'Hindi' },
  { title: 'Masaan', year: 2015, language: 'Hindi' },
  { title: '12th Fail', year: 2023, language: 'Hindi' },
  { title: 'Dil Chahta Hai', year: 2001, language: 'Hindi' },
  { title: 'Haider', year: 2014, language: 'Hindi' },
  { title: 'Thugs of Hindostan', year: 2018, language: 'Hindi' }, // famous flop
  { title: 'Bombay Velvet', year: 2015, language: 'Hindi' }, // famous flop

  // Telugu (10)
  { title: 'Baahubali: The Beginning', year: 2015, language: 'Telugu' },
  { title: 'Baahubali 2: The Conclusion', year: 2017, language: 'Telugu' },
  { title: 'RRR', year: 2022, language: 'Telugu' },
  { title: 'Eega', year: 2012, language: 'Telugu' },
  { title: 'Mahanati', year: 2018, language: 'Telugu' },
  { title: 'Jersey', year: 2019, language: 'Telugu' },
  { title: 'Rangasthalam', year: 2018, language: 'Telugu' },
  { title: 'C/o Kancharapalem', year: 2018, language: 'Telugu' },
  { title: 'Kalki 2898 AD', year: 2024, language: 'Telugu' },
  { title: 'Adipurush', year: 2023, language: 'Telugu' }, // famous flop

  // Malayalam (10)
  { title: 'Drishyam', year: 2013, language: 'Malayalam' },
  { title: 'Kumbalangi Nights', year: 2019, language: 'Malayalam' },
  { title: 'Premam', year: 2015, language: 'Malayalam' },
  { title: 'Bangalore Days', year: 2014, language: 'Malayalam' },
  { title: 'Manjummel Boys', year: 2024, language: 'Malayalam' },
  { title: 'Aavesham', year: 2024, language: 'Malayalam' },
  { title: 'Joji', year: 2021, language: 'Malayalam' },
  { title: 'Maheshinte Prathikaaram', year: 2016, language: 'Malayalam' },
  { title: 'Minnal Murali', year: 2021, language: 'Malayalam' },
  { title: 'Bramayugam', year: 2024, language: 'Malayalam' },

  // Kannada (6)
  { title: 'K.G.F: Chapter 1', year: 2018, language: 'Kannada' },
  { title: 'Kantara', year: 2022, language: 'Kannada' },
  { title: 'Ulidavaru Kandanthe', year: 2014, language: 'Kannada' },
  { title: 'Garuda Gamana Vrishabha Vahana', year: 2021, language: 'Kannada' },
  { title: '777 Charlie', year: 2022, language: 'Kannada' },
  { title: 'Lucia', year: 2013, language: 'Kannada' },

  // English (14 — blockbusters, cult & flops)
  { title: 'The Dark Knight', year: 2008, language: 'English' },
  { title: 'Inception', year: 2010, language: 'English' },
  { title: 'Interstellar', year: 2014, language: 'English' },
  { title: 'Mad Max: Fury Road', year: 2015, language: 'English' },
  { title: 'Whiplash', year: 2014, language: 'English' },
  { title: 'Pulp Fiction', year: 1994, language: 'English' },
  { title: 'The Godfather', year: 1972, language: 'English' },
  { title: 'Spider-Man: Into the Spider-Verse', year: 2018, language: 'English' },
  { title: 'Oppenheimer', year: 2023, language: 'English' },
  { title: 'Dune: Part Two', year: 2024, language: 'English' },
  { title: 'Everything Everywhere All at Once', year: 2022, language: 'English' },
  { title: 'Get Out', year: 2017, language: 'English' },
  { title: 'Morbius', year: 2022, language: 'English' }, // famous flop
  { title: 'Cats', year: 2019, language: 'English' }, // famous flop

  // Korean (10)
  { title: 'Parasite', year: 2019, language: 'Korean' },
  { title: 'Oldboy', year: 2003, language: 'Korean' },
  { title: 'Memories of Murder', year: 2003, language: 'Korean' },
  { title: 'Train to Busan', year: 2016, language: 'Korean' },
  { title: 'The Handmaiden', year: 2016, language: 'Korean' },
  { title: 'Decision to Leave', year: 2022, language: 'Korean' },
  { title: 'I Saw the Devil', year: 2010, language: 'Korean' },
  { title: 'Burning', year: 2018, language: 'Korean' },
  { title: 'Past Lives', year: 2023, language: 'Korean' },
  { title: 'The Chaser', year: 2008, language: 'Korean' },
];
