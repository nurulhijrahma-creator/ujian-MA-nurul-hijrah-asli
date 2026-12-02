import type {
  ClassRoom,
  ExamSchedule,
  GoogleSheetsConfig,
  QuestionBank,
  StudentParticipant,
  Subject,
  UserAccount,
} from '../types';

export const SEED_USERS: UserAccount[] = [
  {
    id: 'usr_admin',
    nama: 'Rizki',
    username: 'admin',
    password: 'admin123',
    role: 'super_admin',
    mapelAmpuan: 'Semua Mata Pelajaran',
    aktif: true,
    createdAt: 1730000000000,
  },
  {
    id: 'usr_op1',
    nama: 'Hendra Wijaya',
    username: 'operator',
    password: 'op123',
    role: 'operator',
    mapelAmpuan: 'Operator Ujian',
    aktif: true,
    createdAt: 1730000001000,
  },
  {
    id: 'usr_guru1',
    nama: 'Ustadz Ahmad Fauzi, S.Ag',
    username: 'ahmad',
    password: 'guru123',
    role: 'guru',
    mapelAmpuan: 'Pendidikan Agama Islam',
    aktif: true,
    createdAt: 1730000002000,
  },
  {
    id: 'usr_guru2',
    nama: 'Siti Aminah, S.Pd',
    username: 'siti',
    password: 'guru123',
    role: 'guru',
    mapelAmpuan: 'Matematika',
    aktif: true,
    createdAt: 1730000003000,
  },
];

export const SEED_SUBJECTS: Subject[] = [
  { id: 'mapel_pai', kode: 'PAI-01', nama: 'Pendidikan Agama Islam', kkm: 75, deskripsi: 'Al-Quran Hadits, Akidah Akhlak, Fikih, SKI' },
  { id: 'mapel_mtk', kode: 'MTK-02', nama: 'Matematika', kkm: 72, deskripsi: 'Matematika Wajib MA' },
  { id: 'mapel_bin', kode: 'BIN-03', nama: 'Bahasa Indonesia', kkm: 75, deskripsi: 'Literasi & Tata Bahasa' },
  { id: 'mapel_big', kode: 'BIG-04', nama: 'Bahasa Inggris', kkm: 72, deskripsi: 'Reading & Grammar' },
];

export const SEED_CLASSES: ClassRoom[] = [
  { id: 'kls_x_ipa1', nama: 'X IPA 1', tingkat: 'X', jurusan: 'IPA' },
  { id: 'kls_xi_ips1', nama: 'XI IPS 1', tingkat: 'XI', jurusan: 'IPS' },
  { id: 'kls_xii_ipa1', nama: 'XII IPA 1', tingkat: 'XII', jurusan: 'IPA' },
];

export const SEED_STUDENTS: StudentParticipant[] = [
  { id: 'sis_1', nama: 'Muhammad Farhan', noPeserta: 'NH-2026-001', kelasId: 'kls_xii_ipa1', kelasNama: 'XII IPA 1', jenisKelamin: 'L', aktif: true },
  { id: 'sis_2', nama: 'Aisyah Putri Rahma', noPeserta: 'NH-2026-002', kelasId: 'kls_xii_ipa1', kelasNama: 'XII IPA 1', jenisKelamin: 'P', aktif: true },
  { id: 'sis_3', nama: 'Zainal Abidin', noPeserta: 'NH-2026-003', kelasId: 'kls_xi_ips1', kelasNama: 'XI IPS 1', jenisKelamin: 'L', aktif: true },
  { id: 'sis_4', nama: 'Nabila Khairunnisa', noPeserta: 'NH-2026-004', kelasId: 'kls_x_ipa1', kelasNama: 'X IPA 1', jenisKelamin: 'P', aktif: true },
];

export const SEED_BANKS: QuestionBank[] = [
  {
    id: 'bank_pai_1',
    judul: 'Asesmen Akhir Semester PAI Kelas XII',
    mapelId: 'mapel_pai',
    mapelNama: 'Pendidikan Agama Islam',
    tingkat: 'XII',
    guruId: 'usr_guru1',
    guruNama: 'Ustadz Ahmad Fauzi, S.Ag',
    updatedAt: 1730000100000,
    questions: [
      {
        id: 'pai_q1',
        tipe: 'PG',
        pertanyaan: 'Apabila nun sukun atau tanwin bertemu dengan huruf ba (ب), maka hukum bacaannya disebut...',
        opsi: {
          A: 'Idzhar Halqi',
          B: 'Iqlab',
          C: 'Idgham Bighunnah',
          D: 'Ikhfa Haqiqi',
          E: 'Idgham Bilaghunnah',
        },
        kunciPG: 'B',
        bobot: 2,
        pembahasan: 'Hukum bacaan nun mati/tanwin bertemu ba adalah Iqlab (bunyi berubah menjadi mim disertai dengung).',
      },
      {
        id: 'pai_q2',
        tipe: 'PG_KOMPLEKS',
        pertanyaan: 'Manakah yang termasuk rukun iman dalam ajaran Islam? (Pilih lebih dari satu jawaban benar)',
        opsi: {
          A: 'Iman kepada Allah SWT',
          B: 'Menunaikan zakat fitrah',
          C: 'Iman kepada Malaikat-malaikat Allah',
          D: 'Berpuasa di bulan Ramadhan',
          E: 'Iman kepada Hari Akhir',
        },
        kunciKompleks: ['A', 'C', 'E'],
        bobot: 2,
      },
      {
        id: 'pai_q3',
        tipe: 'BENAR_SALAH',
        pertanyaan: 'Surah Al-Fatihah terdiri atas 7 ayat dan disebut juga Ummul Kitab.',
        kunciBenarSalah: 'BENAR',
        bobot: 1,
      },
      {
        id: 'pai_q4',
        tipe: 'MENJODOHKAN',
        pertanyaan: 'Pasangkan kitab suci berikut dengan nabi penerimanya secara tepat:',
        pasangan: [
          { id: 'm1', kiri: 'Kitab Taurat', kanan: 'Nabi Musa AS' },
          { id: 'm2', kiri: 'Kitab Zabur', kanan: 'Nabi Daud AS' },
          { id: 'm3', kiri: 'Kitab Injil', kanan: 'Nabi Isa AS' },
        ],
        bobot: 3,
      },
      {
        id: 'pai_q5',
        tipe: 'ISIAN',
        pertanyaan: 'Kota tempat Nabi Muhammad SAW menerima wahyu pertama kali adalah...',
        kunciIsian: ['Makkah', 'Mekah', 'Gua Hira'],
        bobot: 2,
      },
    ],
  },
  {
    id: 'bank_mtk_1',
    judul: 'Latihan Ujian Matematika Wajib',
    mapelId: 'mapel_mtk',
    mapelNama: 'Matematika',
    tingkat: 'XII',
    guruId: 'usr_guru2',
    guruNama: 'Siti Aminah, S.Pd',
    updatedAt: 1730000101000,
    questions: [
      {
        id: 'mtk_q1',
        tipe: 'PG',
        pertanyaan: 'Jika f(x) = 3x - 5, maka nilai dari f(4) adalah...',
        opsi: { A: '5', B: '7', C: '9', D: '12', E: '17' },
        kunciPG: 'B',
        bobot: 2,
      },
      {
        id: 'mtk_q2',
        tipe: 'URAIAN',
        pertanyaan: 'Sebuah dadu bermata enam dilempar satu kali. Tentukan peluang munculnya mata dadu bilangan prima beserta penjelasannya!',
        rubrikUraian: 'Bilangan prima pada dadu = {2, 3, 5} ada 3. Ruang sampel = 6. Peluang = 3/6 = 1/2.',
        bobot: 4,
      },
    ],
  },
];

export const SEED_SCHEDULES: ExamSchedule[] = [
  {
    id: 'jdw_pai_xii',
    judul: 'Asesmen Akhir Semester PAI',
    mapelId: 'mapel_pai',
    mapelNama: 'Pendidikan Agama Islam',
    kelasIds: ['kls_x_ipa1', 'kls_xi_ips1', 'kls_xii_ipa1'],
    bankId: 'bank_pai_1',
    bankJudul: 'Asesmen Akhir Semester PAI Kelas XII',
    jumlahSoal: 5,
    durasiMenit: 60,
    acakSoal: true,
    acakOpsi: true,
    batasPelanggaranTab: 3,
    modeKamera: 'snapshot',
    sesi: 'Sesi 1 (07.30 - 09.30)',
    token: 'NH2026',
    status: 'Aktif',
    kkm: 75,
    createdAt: 1730000200000,
    updatedAt: 1730000200000,
  },
  {
    id: 'jdw_mtk_xii',
    judul: 'Uji Kompetensi Matematika Wajib',
    mapelId: 'mapel_mtk',
    mapelNama: 'Matematika',
    kelasIds: ['kls_xii_ipa1'],
    bankId: 'bank_mtk_1',
    bankJudul: 'Latihan Ujian Matematika Wajib',
    jumlahSoal: 2,
    durasiMenit: 45,
    acakSoal: false,
    acakOpsi: false,
    batasPelanggaranTab: 3,
    modeKamera: 'off',
    sesi: 'Sesi 2 (10.00 - 11.30)',
    token: 'MTK123',
    status: 'Draft',
    kkm: 72,
    createdAt: 1730000205000,
    updatedAt: 1730000205000,
  },
];

export const DEFAULT_SHEETS_CONFIG: GoogleSheetsConfig = {
  webhookUrl: '',
  autoSyncOnSubmit: false,
};
