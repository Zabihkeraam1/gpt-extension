const express = require('express');
const cors = require('cors');
const WebSocket = require('ws');
const http = require('http');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = 3000;

app.use(cors());
app.use(express.json());

const clients = new Set();

wss.on('connection', (ws) => {
  console.log('Client connected');
  clients.add(ws);

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      console.log('Received from client:', data);
      
      ws.send(JSON.stringify({ 
        type: 'acknowledge', 
        data: 'Message received by server' 
      }));
    } catch (error) {
      console.error('Error parsing message:', error);
    }
  });

  ws.on('close', () => {
    console.log('Client disconnected');
    clients.delete(ws);
  });
});

app.post('/api/chatgpt', async (req, res) => {
  try {
    const { prompt, clientId = 'default' } = req.body;
    
    if (!prompt) {
      return res.status(400).json({ error: 'Prompt is required' });
    }

    console.log('Processing prompt:', prompt.substring(0, 100) + '...');

    const message = {
      type: 'processRequest',
      data: { prompt, clientId },
      timestamp: Date.now()
    };

    let responded = false;
    
    clients.forEach(client => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify(message));
        
        client.once('message', (response) => {
          try {
            const responseData = JSON.parse(response);
            if (responseData.type === 'chatgptResponse' && !responded) {
              responded = true;
              res.json({ 
                success: true, 
                response: responseData.data 
              });
            }
          } catch (error) {
            console.error('Error parsing response:', error);
            if (!responded) {
              responded = true;
              res.status(500).json({ error: 'Failed to parse response' });
            }
          }
        });
      }
    });

    setTimeout(() => {
      if (!responded) {
        responded = true;
        res.status(408).json({ 
          error: 'No extension response received. Make sure the Chrome extension is installed and active.' 
        });
      }
    }, 10000);

  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: 'Failed to process request' });
  }
});

app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    clients: clients.size,
    message: clients.size > 0 ? 'Extension connected' : 'No extension connected'
  });
});

server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`WebSocket server running on ws://localhost:${PORT}`);
  console.log('Test endpoint: POST http://localhost:3000/api/chatgpt');
});