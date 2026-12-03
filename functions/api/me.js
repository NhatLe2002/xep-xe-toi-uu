import { json } from '../../server/auth.js';

export const onRequestGet = ({ data }) => json({ email: data.user });
