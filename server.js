const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const express = require('express');
const { ensureDatabase } = require('./db-setup');

const PORT = process.env.PORT || 3001;

async function main() {
    await ensureDatabase(false);               // creates + fills the database the first time

    const pool = require('./config/db');       // loaded AFTER the password is known
    const gameRoutes = require('./routes/gameRoutes');

    const app = express();
    app.use(express.json());
    app.use(express.static(path.join(__dirname, 'public')));

    app.get('/api/health', async (req, res) => {
        try {
            const r = await pool.query('SELECT current_database() AS database');
            res.json({ status: 'success', database: r.rows[0].database });
        } catch (e) {
            res.status(500).json({ status: 'error', message: 'Database connection failed' });
        }
    });

    app.use('/api/game', gameRoutes);

    app.listen(PORT, () => {
        console.log('\n==============================================');
        console.log('  CIPHER HEIST is running!');
        console.log('  Open this in Chrome:  http://localhost:' + PORT);
        console.log('  (keep this window open while you play)');
        console.log('==============================================\n');
    });
}

main().catch((e) => {
    console.error('\nCould not start the game:\n' + e.message);
    process.exit(1);
});
