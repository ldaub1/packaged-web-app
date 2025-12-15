import { getApps, initializeApp } from 'firebase/app'
import {
  addDoc,
  collection,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
} from 'firebase/firestore'

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

const configValues = Object.values(firebaseConfig)
const firebaseConfigured = configValues.every((value) => Boolean(value))

let db
if (firebaseConfigured) {
  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig)
  db = getFirestore(app)
}

const LEADERBOARD_COLLECTION = 'lightup-leaderboard'
const DEFAULT_LEADERBOARD_LIMIT = 10

export { firebaseConfigured, DEFAULT_LEADERBOARD_LIMIT }

export async function fetchLeaderboard(limitCount = DEFAULT_LEADERBOARD_LIMIT) {
  if (!firebaseConfigured) {
    return []
  }

  try {
    const leaderboardQuery = query(
      collection(db, LEADERBOARD_COLLECTION),
      orderBy('timeMs', 'asc'),
      limit(limitCount)
    )

    const snapshot = await getDocs(leaderboardQuery)
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
  } catch (error) {
    console.error('Error fetching leaderboard:', error)
    return []
  }
}

export async function submitTime(timeMs, playerName) {
  if (!firebaseConfigured) {
    throw new Error(
      'Firebase is not configured. Add the Vite env variables so the app can write scores.'
    )
  }

  const trimmedName = playerName.trim()
  if (!trimmedName) {
    throw new Error('Please enter a name before saving.')
  }

  try {
    await addDoc(collection(db, LEADERBOARD_COLLECTION), {
      name: trimmedName,
      timeMs,
      createdAt: serverTimestamp(),
    })
  } catch (error) {
    console.error('Error submitting time:', error)
    throw error
  }
}
