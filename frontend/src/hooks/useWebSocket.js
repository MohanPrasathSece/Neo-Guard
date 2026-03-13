import { useState, useEffect, useRef } from 'react'

export function useWebSocket(patientId) {
  const [vitals, setVitals] = useState(null)
  const [alerts, setAlerts] = useState([])
  const [connected, setConnected] = useState(false)
  const [history, setHistory] = useState([])
  const [cga, setCga] = useState(null)
  const [phase, setPhase] = useState(null)
  const [gaCat, setGaCat] = useState(null)

  const wsRef = useRef(null)
  const reconnectTimeoutRef = useRef(null)

  useEffect(() => {
    if (!patientId) return

    const WS_BASE = import.meta.env.VITE_WS_URL || (window.location.protocol === 'https:' ? `wss://${window.location.host}/api` : `ws://${window.location.host}/api`)
    const WS_URL = `${WS_BASE}/ws/${patientId}`
    const API_BASE = import.meta.env.VITE_API_URL || '/api'

    let pollingInterval = null

    const fetchStatus = async () => {
      try {
        const token = localStorage.getItem('neoguard_token')
        const headers = { Authorization: `Bearer ${token}` }
        
        const [vitalsRes, alertsRes] = await Promise.all([
          fetch(`${API_BASE}/patients/${patientId}/vitals?limit=60`, { headers }),
          fetch(`${API_BASE}/patients/${patientId}/alerts`, { headers })
        ])

        if (vitalsRes.ok && alertsRes.ok) {
          const vitalsData = await vitalsRes.json()
          const alertsData = await alertsRes.json()

          if (vitalsData && vitalsData.length > 0) {
            const latest = vitalsData[vitalsData.length - 1]
            setVitals(latest)
            setHistory(vitalsData)
            setAlerts(alertsData || [])
            
            // Note: Corrected GA, Phase, etc. should be in the patient object
            // but for simple sync we focus on vitals/alerts
            if (alertsData?.some(a => a.severity === 'CRITICAL' && !a.acknowledged)) {
              playAlertSound()
            }
          }
        }
      } catch (err) {
        console.error('Polling error:', err)
      }
    }

    const connect = () => {
      try {
        // Vercel doesn't support WebSockets, so this will likely fail
        // but we keep it for local development support
        const ws = new WebSocket(WS_URL)

        ws.onopen = () => {
          setConnected(true)
          if (pollingInterval) clearInterval(pollingInterval)
          console.log(`WebSocket connected for patient ${patientId}`)
        }

        ws.onmessage = (event) => {
          const data = JSON.parse(event.data)
          if (data.type === 'vitals') {
            setVitals(data.vitals)
            setAlerts(data.alerts || [])
            setCga(data.cga)
            setPhase(data.phase)
            setGaCat(data.ga_cat)
            setHistory(prev => [...prev, data.vitals].slice(-60))
            if (data.alerts?.some(a => a.severity === 'CRITICAL')) playAlertSound()
          } else if (data.type === 'alert_acknowledged') {
            setAlerts(prev => prev.map(a => a.alert_id === data.alert_id ? { ...a, acknowledged: true, acknowledged_by: data.acknowledged_by, acknowledged_at: data.acknowledged_at } : a))
          }
        }

        ws.onerror = () => setConnected(false)
        ws.onclose = () => {
          setConnected(false)
          // Fallback to polling on close
          if (!pollingInterval) {
            pollingInterval = setInterval(fetchStatus, 3000)
            fetchStatus()
          }
          reconnectTimeoutRef.current = setTimeout(connect, 10000)
        }
        wsRef.current = ws
      } catch (error) {
        setConnected(false)
        if (!pollingInterval) {
          pollingInterval = setInterval(fetchStatus, 3000)
          fetchStatus()
        }
        reconnectTimeoutRef.current = setTimeout(connect, 10000)
      }
    }

    connect()

    return () => {
      if (wsRef.current) wsRef.current.close()
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current)
      if (pollingInterval) clearInterval(pollingInterval)
    }
  }, [patientId])

  const playAlertSound = () => {
    try {
      const audioContext = new (window.AudioContext || window.webkitAudioContext)()
      const oscillator = audioContext.createOscillator()
      const gainNode = audioContext.createGain()

      oscillator.connect(gainNode)
      gainNode.connect(audioContext.destination)

      oscillator.frequency.value = 800
      oscillator.type = 'sine'

      gainNode.gain.setValueAtTime(0.3, audioContext.currentTime)
      gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.1)

      oscillator.start(audioContext.currentTime)
      oscillator.stop(audioContext.currentTime + 0.1)
    } catch (error) {
      console.error('Alert sound failed:', error)
    }
  }

  return { vitals, alerts, connected, history, cga, phase, gaCat }
}
