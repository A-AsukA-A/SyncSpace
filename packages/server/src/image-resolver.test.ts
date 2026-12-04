import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isBoilerplateWikiFile,
  isUnrecognizableVectorThumb,
  pickBestWikiMediaItem,
  type WikiMediaItem,
} from './image-resolver.js';

describe('Wikipedia Product Photo Resolver', () => {
  it('flags generic device vector mockups while preserving logos and raster photos', () => {
    assert.equal(
      isUnrecognizableVectorThumb(
        'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7c/IPhone_16_Vector.svg/330px-IPhone_16_Vector.svg.png'
      ),
      true
    );
    assert.equal(isUnrecognizableVectorThumb('File:IPhone_16_Pro_Vector.svg'), true);
    assert.equal(isUnrecognizableVectorThumb('File:IPhone_17_Pro_(2025).svg'), true);

    assert.equal(
      isUnrecognizableVectorThumb(
        'https://thumb.wikimedia.org/wikipedia/commons/thumb/f/fa/Apple_logo_black.svg/330px-Apple_logo_black.svg.png'
      ),
      false
    );
    assert.equal(isUnrecognizableVectorThumb('File:Tsmc.svg'), false);
    assert.equal(isUnrecognizableVectorThumb('File:Samsung_Galaxy_A16_5G_2025.jpg'), false);
    assert.equal(isBoilerplateWikiFile('File:Commons-logo.svg'), true);
    assert.equal(isBoilerplateWikiFile('File:Cosmic_Orange_iPhone_17_Pro_Max.jpg'), false);
  });

  it('picks recognizable rear/product raster photos over *_Vector.svg for iPhone models', () => {
    const iphone16Items: WikiMediaItem[] = [
      {
        title: 'File:IPhone_16_Vector.svg',
        type: 'image',
        leadImage: true,
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/7/7c/IPhone_16_Vector.svg/330px-IPhone_16_Vector.svg.png' },
        ],
      },
      {
        title: 'File:IPhone_16_Ultramarine_Rear.png',
        type: 'image',
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/a/a0/IPhone_16_Ultramarine_Rear.png/500px-IPhone_16_Ultramarine_Rear.png' },
        ],
      },
    ];
    assert.equal(
      pickBestWikiMediaItem(iphone16Items, 'iPhone 16'),
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a0/IPhone_16_Ultramarine_Rear.png/500px-IPhone_16_Ultramarine_Rear.png'
    );

    const iphone16ProItems: WikiMediaItem[] = [
      {
        title: 'File:IPhone_16_Pro_Vector.svg',
        type: 'image',
        leadImage: true,
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/d/d2/IPhone_16_Pro_Vector.svg/330px-IPhone_16_Pro_Vector.svg.png' },
        ],
      },
      {
        title: 'File:IPhone_16_Pro_Max_Desert_Titanium_Rear.png',
        type: 'image',
        caption: { text: 'The rear of an iPhone 16 Pro Max in Desert Titanium' },
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/e/e2/IPhone_16_Pro_Max_Desert_Titanium_Rear.png/500px-IPhone_16_Pro_Max_Desert_Titanium_Rear.png' },
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/e/e2/IPhone_16_Pro_Max_Desert_Titanium_Rear.png/1280px-IPhone_16_Pro_Max_Desert_Titanium_Rear.png' },
        ],
      },
      {
        title: 'File:Camera_control_of_iPhone_16_Pro.jpg',
        type: 'image',
        caption: { text: 'Right side of iPhone 16 Pro.' },
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/2/26/Camera_control_of_iPhone_16_Pro.jpg/500px-Camera_control_of_iPhone_16_Pro.jpg' },
        ],
      },
    ];
    assert.equal(
      pickBestWikiMediaItem(iphone16ProItems, 'iPhone 16 Pro'),
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e2/IPhone_16_Pro_Max_Desert_Titanium_Rear.png/500px-IPhone_16_Pro_Max_Desert_Titanium_Rear.png'
    );

    const iphone17ProItems: WikiMediaItem[] = [
      {
        title: 'File:IPhone_17_Pro_Vector.svg',
        type: 'image',
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/f/f5/IPhone_17_Pro_Vector.svg/250px-IPhone_17_Pro_Vector.svg.png' },
        ],
      },
      {
        title: 'File:IPhone_17_Pro_(2025).svg',
        type: 'image',
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/5/5f/IPhone_17_Pro_%282025%29.svg/330px-IPhone_17_Pro_%282025%29.svg.png' },
        ],
      },
      {
        title: 'File:Cosmic_Orange_iPhone_17_Pro_Max.jpg',
        type: 'image',
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/9/92/Cosmic_Orange_iPhone_17_Pro_Max.jpg/500px-Cosmic_Orange_iPhone_17_Pro_Max.jpg' },
        ],
      },
    ];
    assert.equal(
      pickBestWikiMediaItem(iphone17ProItems, 'iPhone 17 Pro Max'),
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/92/Cosmic_Orange_iPhone_17_Pro_Max.jpg/500px-Cosmic_Orange_iPhone_17_Pro_Max.jpg'
    );

    const iphone15Items: WikiMediaItem[] = [
      {
        title: 'File:IPhone_15_Vector.svg',
        type: 'image',
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/e/ee/IPhone_15_Vector.svg/330px-IPhone_15_Vector.svg.png' },
        ],
      },
      {
        title: 'File:IPhone_Series.jpg',
        type: 'image',
        caption: { text: 'Face and back of iPhone 15 series' },
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/9/93/IPhone_Series.jpg/500px-IPhone_Series.jpg' },
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/9/93/IPhone_Series.jpg/1280px-IPhone_Series.jpg' },
        ],
      },
      {
        title: 'File:IPhone_15.jpeg',
        type: 'image',
        srcset: [
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/2/2b/IPhone_15.jpeg/120px-IPhone_15.jpeg' },
          { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/2/2b/IPhone_15.jpeg/250px-IPhone_15.jpeg' },
        ],
      },
    ];
    assert.equal(
      pickBestWikiMediaItem(iphone15Items, 'iPhone 15'),
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/93/IPhone_Series.jpg/500px-IPhone_Series.jpg'
    );
  });
});
