import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { fetchLeaderboard, firebaseConfigured, submitTime } from './firebase/client'

const GRID_SIZE = 7
const DIRECTIONS = [
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
]

// Seeded random number generator for reproducible puzzles
function seededRandom(seed) {
  let s = seed
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    return s / 0x7fffffff
  }
}

// Shuffle array in place using Fisher-Yates
function shuffle(array, random) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[array[i], array[j]] = [array[j], array[i]]
  }
  return array
}

// Generate a smart, solvable Akari puzzle
function generatePuzzle(seed = Date.now()) {
  const random = seededRandom(seed)
  
  // Try multiple times to generate a good puzzle
  for (let attempt = 0; attempt < 10; attempt++) {
    const result = tryGeneratePuzzle(random)
    if (result) return { ...result, seed }
  }
  
  // Fallback to a simple guaranteed puzzle
  return generateFallbackPuzzle(seed)
}

function tryGeneratePuzzle(random) {
  const board = Array.from({ length: GRID_SIZE }, () =>
    Array.from({ length: GRID_SIZE }, () => ({ type: 'white' }))
  )
  
  const wallPositions = []
  
  // Strategy 1: Place walls with partial symmetry for aesthetics
  // Aim for 20-30% coverage with interesting patterns
  const useSymmetry = random() < 0.6
  const wallDensity = 0.18 + random() * 0.12
  const targetWalls = Math.floor(GRID_SIZE * GRID_SIZE * wallDensity)
  
  // Create some wall clusters and scattered walls
  const clusterCount = Math.floor(2 + random() * 2)
  
  for (let c = 0; c < clusterCount; c++) {
    // Random cluster center (avoid edges for better puzzles)
    const centerRow = 1 + Math.floor(random() * (GRID_SIZE - 2))
    const centerCol = 1 + Math.floor(random() * (GRID_SIZE - 2))
    const clusterSize = 1 + Math.floor(random() * 3)
    
    for (let i = 0; i < clusterSize; i++) {
      const dr = Math.floor(random() * 3) - 1
      const dc = Math.floor(random() * 3) - 1
      const row = Math.max(0, Math.min(GRID_SIZE - 1, centerRow + dr))
      const col = Math.max(0, Math.min(GRID_SIZE - 1, centerCol + dc))
      
      if (board[row][col].type === 'white') {
        board[row][col] = { type: 'wall' }
        wallPositions.push([row, col])
        
        // Add symmetric wall for visual appeal
        if (useSymmetry && random() < 0.7) {
          const symRow = GRID_SIZE - 1 - row
          const symCol = GRID_SIZE - 1 - col
          if (board[symRow][symCol].type === 'white') {
            board[symRow][symCol] = { type: 'wall' }
            wallPositions.push([symRow, symCol])
          }
        }
      }
    }
  }
  
  // Add some scattered walls
  while (wallPositions.length < targetWalls) {
    const row = Math.floor(random() * GRID_SIZE)
    const col = Math.floor(random() * GRID_SIZE)
    
    if (board[row][col].type === 'white') {
      board[row][col] = { type: 'wall' }
      wallPositions.push([row, col])
    }
  }
  
  // Now find a valid solution using constraint propagation
  const solution = new Set()
  const lit = new Set()
  
  const isWall = (r, c) => {
    if (r < 0 || r >= GRID_SIZE || c < 0 || c >= GRID_SIZE) return true
    const cell = board[r][c]
    return cell.type === 'wall' || cell.type === 'clue'
  }
  
  const canPlaceBulb = (row, col) => {
    if (board[row][col].type !== 'white') return false
    const key = `${row}-${col}`
    if (solution.has(key)) return false
    
    // Check for conflicts with existing bulbs
    for (const [dr, dc] of DIRECTIONS) {
      let r = row + dr
      let c = col + dc
      while (!isWall(r, c)) {
        if (solution.has(`${r}-${c}`)) return false
        r += dr
        c += dc
      }
    }
    return true
  }
  
  const placeBulb = (row, col) => {
    const key = `${row}-${col}`
    solution.add(key)
    lit.add(key)
    
    for (const [dr, dc] of DIRECTIONS) {
      let r = row + dr
      let c = col + dc
      while (!isWall(r, c)) {
        lit.add(`${r}-${c}`)
        r += dr
        c += dc
      }
    }
  }
  
  // Get all white cells and prioritize corners/edges of regions
  const whiteCells = []
  for (let row = 0; row < GRID_SIZE; row++) {
    for (let col = 0; col < GRID_SIZE; col++) {
      if (board[row][col].type === 'white') {
        // Calculate "constraint score" - cells near walls are more constrained
        let nearWalls = 0
        for (const [dr, dc] of DIRECTIONS) {
          if (isWall(row + dr, col + dc)) nearWalls++
        }
        whiteCells.push({ row, col, score: nearWalls + random() * 0.5 })
      }
    }
  }
  
  // Sort by constraint score (higher = place bulb here first)
  whiteCells.sort((a, b) => b.score - a.score)
  
  // Place bulbs greedily, prioritizing constrained cells
  for (const { row, col } of whiteCells) {
    const key = `${row}-${col}`
    if (!lit.has(key) && canPlaceBulb(row, col)) {
      placeBulb(row, col)
    }
  }
  
  // Verify all white cells are lit
  for (let row = 0; row < GRID_SIZE; row++) {
    for (let col = 0; col < GRID_SIZE; col++) {
      if (board[row][col].type === 'white' && !lit.has(`${row}-${col}`)) {
        return null // Failed to light everything, try again
      }
    }
  }
  
  // Add clues strategically
  // Clues should help guide the player and make the puzzle interesting
  const cluePositions = []
  
  for (const [row, col] of wallPositions) {
    let adjacentBulbs = 0
    let adjacentWhite = 0
    
    for (const [dr, dc] of DIRECTIONS) {
      const nr = row + dr
      const nc = col + dc
      if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE) {
        if (board[nr][nc].type === 'white') {
          adjacentWhite++
          if (solution.has(`${nr}-${nc}`)) adjacentBulbs++
        }
      }
    }
    
    // Add clue with some probability, favoring walls adjacent to bulbs
    // 0-clues are very helpful, high-number clues are interesting
    const isInteresting = adjacentBulbs === 0 || adjacentBulbs >= 2
    const shouldAddClue = isInteresting ? random() < 0.7 : random() < 0.4
    
    if (shouldAddClue && adjacentWhite > 0) {
      board[row][col] = { type: 'clue', number: adjacentBulbs }
      cluePositions.push([row, col])
    }
  }
  
  // Ensure we have at least some clues
  if (cluePositions.length < 3) {
    const remainingWalls = wallPositions.filter(
      ([r, c]) => board[r][c].type === 'wall'
    )
    shuffle(remainingWalls, random)
    
    for (const [row, col] of remainingWalls.slice(0, 3 - cluePositions.length)) {
      let adjacentBulbs = 0
      for (const [dr, dc] of DIRECTIONS) {
        const nr = row + dr
        const nc = col + dc
        if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE) {
          if (solution.has(`${nr}-${nc}`)) adjacentBulbs++
        }
      }
      board[row][col] = { type: 'clue', number: adjacentBulbs }
    }
  }
  
  let whiteCount = 0
  board.forEach((r) =>
    r.forEach((cell) => {
      if (cell.type === 'white') whiteCount++
    })
  )
  
  return { board, totalWhiteCells: whiteCount }
}

// Fallback puzzle that's guaranteed to work
function generateFallbackPuzzle(seed) {
  const board = Array.from({ length: GRID_SIZE }, () =>
    Array.from({ length: GRID_SIZE }, () => ({ type: 'white' }))
  )
  
  // Simple cross pattern
  const mid = Math.floor(GRID_SIZE / 2)
  board[mid][mid] = { type: 'clue', number: 0 }
  board[0][mid] = { type: 'clue', number: 1 }
  board[GRID_SIZE - 1][mid] = { type: 'clue', number: 1 }
  board[mid][0] = { type: 'clue', number: 1 }
  board[mid][GRID_SIZE - 1] = { type: 'clue', number: 1 }
  
  // Add corner walls
  board[0][0] = { type: 'wall' }
  board[0][GRID_SIZE - 1] = { type: 'wall' }
  board[GRID_SIZE - 1][0] = { type: 'wall' }
  board[GRID_SIZE - 1][GRID_SIZE - 1] = { type: 'wall' }
  
  let whiteCount = 0
  board.forEach((r) =>
    r.forEach((cell) => {
      if (cell.type === 'white') whiteCount++
    })
  )
  
  return { board, totalWhiteCells: whiteCount, seed }
}

function formatTime(ms) {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const centiseconds = Math.floor((ms % 1000) / 10)
  return `${minutes}:${seconds.toString().padStart(2, '0')}.${centiseconds.toString().padStart(2, '0')}`
}

function App() {
  const [puzzle, setPuzzle] = useState(() => generatePuzzle())
  const [bulbs, setBulbs] = useState(() => new Set())
  const [marks, setMarks] = useState(() => new Set())

  // Timer state
  const [startTime, setStartTime] = useState(null)
  const [elapsed, setElapsed] = useState(0)
  const [finalTime, setFinalTime] = useState(null)
  const timerRef = useRef(null)

  // Solve / leaderboard state
  const [showModal, setShowModal] = useState(false)
  const [playerName, setPlayerName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [leaderboard, setLeaderboard] = useState([])
  const [leaderboardLoading, setLeaderboardLoading] = useState(true)

  // Load leaderboard on mount
  useEffect(() => {
    if (firebaseConfigured) {
      fetchLeaderboard()
        .then(setLeaderboard)
        .finally(() => setLeaderboardLoading(false))
    } else {
      setLeaderboardLoading(false)
    }
  }, [])

  // Timer effect
  useEffect(() => {
    if (startTime && !finalTime) {
      timerRef.current = setInterval(() => {
        setElapsed(Date.now() - startTime)
      }, 10)
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [startTime, finalTime])

  const toggleCell = (row, col, e) => {
    const cell = puzzle.board[row][col]
    if (cell.type !== 'white') return
    if (finalTime) return // Puzzle already solved

    // Start timer on first interaction
    if (!startTime) {
      setStartTime(Date.now())
    }

    const key = `${row}-${col}`

    if (e.shiftKey || e.button === 2) {
      e.preventDefault()
      setMarks((prev) => {
        const next = new Set(prev)
        if (next.has(key)) next.delete(key)
        else {
          next.add(key)
          setBulbs((p) => {
            const n = new Set(p)
            n.delete(key)
            return n
          })
        }
        return next
      })
      return
    }

    setBulbs((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
        setMarks((p) => {
          const n = new Set(p)
          n.delete(key)
          return n
        })
      }
      return next
    })
  }

  const derived = useMemo(() => {
    const lit = new Set()
    const conflict = new Set()
    const clueStatus = new Map()

    bulbs.forEach((key) => {
      const [row, col] = key.split('-').map(Number)
      lit.add(key)

      DIRECTIONS.forEach(([dr, dc]) => {
        let r = row + dr
        let c = col + dc

        while (r >= 0 && r < GRID_SIZE && c >= 0 && c < GRID_SIZE) {
          const cell = puzzle.board[r][c]
          if (cell.type === 'wall' || cell.type === 'clue') break

          const cellKey = `${r}-${c}`
          if (bulbs.has(cellKey)) {
            conflict.add(key)
            conflict.add(cellKey)
          }
          lit.add(cellKey)

          r += dr
          c += dc
        }
      })
    })

    puzzle.board.forEach((rowCells, row) => {
      rowCells.forEach((cell, col) => {
        if (cell.type !== 'clue') return

        let adjacentBulbs = 0

        DIRECTIONS.forEach(([dr, dc]) => {
          const nr = row + dr
          const nc = col + dc
          if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) return

          if (bulbs.has(`${nr}-${nc}`)) adjacentBulbs++
        })

        const key = `${row}-${col}`
        if (adjacentBulbs === cell.number) {
          clueStatus.set(key, 'satisfied')
        } else if (adjacentBulbs > cell.number) {
          clueStatus.set(key, 'over')
        } else {
          clueStatus.set(key, 'under')
        }
      })
    })

    return { lit, conflict, clueStatus }
  }, [bulbs, puzzle])

  const unlitCount = puzzle.totalWhiteCells - derived.lit.size
  const hasConflicts = derived.conflict.size > 0
  const allCluesSatisfied = Array.from(derived.clueStatus.values()).every(
    (s) => s === 'satisfied'
  )
  const solved = unlitCount === 0 && !hasConflicts && allCluesSatisfied

  // Handle solve
  useEffect(() => {
    if (solved && startTime && !finalTime) {
      const time = Date.now() - startTime
      setFinalTime(time)
      clearInterval(timerRef.current)
      setShowModal(true)
    }
  }, [solved, startTime, finalTime])

  const [submitError, setSubmitError] = useState(null)

  const handleSubmitScore = async () => {
    if (!playerName.trim()) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      await submitTime(finalTime, playerName)
      const updated = await fetchLeaderboard()
      setLeaderboard(updated)
      setShowModal(false)
    } catch (err) {
      console.error('Submit error:', err)
      setSubmitError('Failed to save. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const newPuzzle = useCallback(() => {
    setPuzzle(generatePuzzle())
    setBulbs(new Set())
    setMarks(new Set())
    setStartTime(null)
    setElapsed(0)
    setFinalTime(null)
    setShowModal(false)
    setPlayerName('')
  }, [])

  return (
    <div className="app">
      <header className="header">
        <h1>Light Up</h1>
        <p className="subtitle">Illuminate every cell</p>
      </header>

      <main className="main">
        <div className="timer">
          {formatTime(finalTime ?? elapsed)}
        </div>

        <div className="grid" onContextMenu={(e) => e.preventDefault()}>
          {puzzle.board.map((row, rowIdx) => (
            <div className="row" key={rowIdx}>
              {row.map((cell, colIdx) => {
                const key = `${rowIdx}-${colIdx}`

                if (cell.type === 'wall') {
                  return <div key={key} className="cell cell--wall" />
                }

                if (cell.type === 'clue') {
                  const status = derived.clueStatus.get(key) || 'under'
                  return (
                    <div key={key} className={`cell cell--clue cell--clue-${status}`}>
                      {cell.number}
                    </div>
                  )
                }

                const hasBulb = bulbs.has(key)
                const hasMark = marks.has(key)
                const isLit = derived.lit.has(key)
                const isConflict = derived.conflict.has(key)

                return (
                  <button
                    key={key}
                    type="button"
                    className={[
                      'cell',
                      'cell--white',
                      isLit && 'cell--lit',
                      hasBulb && 'cell--bulb',
                      isConflict && 'cell--conflict',
                      hasMark && 'cell--mark',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={(e) => toggleCell(rowIdx, colIdx, e)}
                    onContextMenu={(e) => toggleCell(rowIdx, colIdx, { ...e, button: 2 })}
                  >
                    {hasBulb && <span className="bulb">●</span>}
                    {hasMark && !hasBulb && <span className="mark">×</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        <div className="stats">
          <span className={unlitCount === 0 ? 'stat stat--good' : 'stat'}>
            {unlitCount} unlit
          </span>
          <span className={!hasConflicts ? 'stat stat--good' : 'stat stat--bad'}>
            {Math.floor(derived.conflict.size / 2)} conflicts
          </span>
          <button className="reset-btn" onClick={newPuzzle}>
            New Puzzle
          </button>
        </div>

        {solved && !showModal && (
          <div className="solved">✓ Solved in {formatTime(finalTime)}!</div>
        )}

        <div className="instructions">
          <p>
            <strong>Click</strong> to place/remove a light bulb
          </p>
          <p>
            <strong>Shift+Click</strong> to mark cells
          </p>
        </div>

        {/* Leaderboard */}
        <div className="leaderboard">
          <h2>Leaderboard</h2>
          {!firebaseConfigured ? (
            <p className="leaderboard-note">Firebase not configured</p>
          ) : leaderboardLoading ? (
            <p className="leaderboard-note">Loading...</p>
          ) : leaderboard.length === 0 ? (
            <p className="leaderboard-note">No times yet. Be the first!</p>
          ) : (
            <ol className="leaderboard-list">
              {leaderboard.map((entry, i) => (
                <li key={entry.id} className="leaderboard-item">
                  <span className="leaderboard-rank">{i + 1}</span>
                  <span className="leaderboard-name">{entry.name}</span>
                  <span className="leaderboard-time">{formatTime(entry.timeMs)}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </main>

      {/* Victory Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>🎉 Congratulations!</h2>
            <p className="modal-time">Your time: {formatTime(finalTime)}</p>
            {firebaseConfigured ? (
              <>
                <input
                  type="text"
                  className="modal-input"
                  placeholder="Enter your name"
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSubmitScore()}
                  autoFocus
                  maxLength={20}
                />
                {submitError && <p className="modal-error">{submitError}</p>}
                <div className="modal-buttons">
                  <button
                    className="modal-btn modal-btn--primary"
                    onClick={handleSubmitScore}
                    disabled={submitting || !playerName.trim()}
                  >
                    {submitting ? 'Saving...' : 'Save to Leaderboard'}
                  </button>
                  <button className="modal-btn" onClick={() => setShowModal(false)}>
                    Skip
                  </button>
                </div>
              </>
            ) : (
              <div className="modal-buttons">
                <button className="modal-btn modal-btn--primary" onClick={newPuzzle}>
                  New Puzzle
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default App
