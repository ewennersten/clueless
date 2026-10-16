import React, { useState, useEffect } from "react";
import { getVersion } from '@tauri-apps/api/app';
import Image from 'next/image';


export function About() {
    const [currentVersion, setCurrentVersion] = useState<string>('0.4.1');

    useEffect(() => {
        // Get current version on mount
        getVersion().then(setCurrentVersion).catch(console.error);
    }, []);

    return (
        <div className="p-4 space-y-4 text-center">
            <div>
                <Image
                    src="icon_128x128.png"
                    alt="Clueless logo"
                    width={64}
                    height={64}
                    className="mx-auto mb-3"
                />
                <h1 className="text-xl font-bold text-gray-900">Clueless</h1>
                <span className="text-sm text-gray-500">v{currentVersion}</span>
            </div>

            <p className="text-sm text-gray-600">
                A local-only task manager. Meetings are transcribed on your computer and turned into suggested tasks.
            </p>

            <p className="text-sm text-gray-600 bg-gray-50 rounded p-3">
                Everything stays on this computer. No accounts, no cloud, no tracking.
            </p>

            <div className="pt-2 border-t border-gray-200">
                <p className="text-xs text-gray-400">
                    Based on Meetily by Zackriya Solutions (MIT)
                </p>
            </div>
        </div>
    )
}
