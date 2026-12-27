/* Makes sure the database exists and is filled. Runs automatically on every start.
   Existing players and scores are never touched. `npm run reset` wipes everything. */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { Client } = require('pg');

const ENV_FILE = path.join(__dirname, '.env');

function settings(database) {
    return {
        user: process.env.DB_USER || 'postgres',
        host: process.env.DB_HOST || 'localhost',
        port: Number(process.env.DB_PORT) || 5432,
        password: process.env.DB_PASSWORD || '',
        database
    };
}

function ask(question) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(a.trim()); }));
}

function savePassword(pw) {
    let text = '';
    try { text = fs.readFileSync(ENV_FILE, 'utf8'); } catch (e) { /* new file */ }
    if (/^DB_PASSWORD=.*$/m.test(text)) text = text.replace(/^DB_PASSWORD=.*$/m, 'DB_PASSWORD=' + pw);
    else text += (text && !text.endsWith('\n') ? '\n' : '') + 'DB_PASSWORD=' + pw + '\n';
    fs.writeFileSync(ENV_FILE, text);
}

async function connect(database) {
    const client = new Client(settings(database));
    await client.connect();
    return client;
}

// Connects, asking for the PostgreSQL password if it is missing or wrong.
async function connectWithPassword(database) {
    for (let attempt = 0; attempt < 4; attempt++) {
        if (!process.env.DB_PASSWORD) {
            console.log('\nCipher Heist needs your PostgreSQL password (the one you chose when you installed PostgreSQL).');
            const pw = await ask('Type it here and press Enter: ');
            process.env.DB_PASSWORD = pw;
            savePassword(pw);
        }
        try {
            return await connect(database);
        } catch (e) {
            if (e.code === '28P01' || /password/i.test(e.message)) {
                console.log('That password was not accepted. Try again.');
                process.env.DB_PASSWORD = '';
                continue;
            }
            throw e;
        }
    }
    throw new Error('The PostgreSQL password was not accepted 4 times.');
}

async function ensureDatabase(reset) {
    const dbName = process.env.DB_NAME || 'cipher_heist_arcade';
    let client;
    try {
        client = await connectWithPassword(dbName);
    } catch (e) {
        if (e.code === '3D000') {            // database does not exist yet: create it
            const admin = await connectWithPassword('postgres');
            console.log('Creating the database "' + dbName + '" ...');
            await admin.query('CREATE DATABASE "' + dbName.replace(/"/g, '') + '"');
            await admin.end();
            client = await connectWithPassword(dbName);
        } else if (e.code === 'ECONNREFUSED') {
            throw new Error('PostgreSQL is not running. Start it (Windows: search "Services", start "postgresql") and try again.');
        } else {
            throw e;
        }
    }

    try {
        const has = await client.query(`SELECT to_regclass('public.cases') AS t`);
        if (reset || !has.rows[0].t) {
            console.log(reset ? 'Resetting the database ...' : 'Building the case files (first start only) ...');
            await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
            for (const file of ['01_schema.sql', '02_seed_data.sql', '03_functions_triggers.sql', '04_views.sql']) {
                await client.query(fs.readFileSync(path.join(__dirname, 'sql', file), 'utf8'));
            }
            console.log('Database ready: 5 cases loaded.');
        }
    } finally {
        await client.end();
    }
}

module.exports = { ensureDatabase };

if (require.main === module) {
    require('dotenv').config({ path: ENV_FILE, quiet: true });
    ensureDatabase(process.argv.includes('--reset'))
        .then(() => process.exit(0))
        .catch((e) => { console.error('\n' + e.message); process.exit(1); });
}
