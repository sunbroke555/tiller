import { describe, expect, it } from 'vitest'

import { storageContents } from '@/features/storage/types'

import { contentAllows, contentList, defaultVolumeType } from './storage-content'

describe('contentAllows (PVE::Storage::Common::content_allows)', () => {
  it('a generic type allows its volume types', () => {
    expect(contentAllows('images,iso', 'vm-vol')).toBe(true)
    expect(contentAllows('images', 'vm-state')).toBe(true)
    expect(contentAllows('rootdir', 'ct-vol')).toBe(true)
    expect(contentAllows('rootdir', 'vm-vol')).toBe(false)
  })

  it('a volume type counts as its generic type, but not as a sibling', () => {
    expect(contentAllows('vm-state', 'images')).toBe(true)
    expect(contentAllows('vm-state', 'vm-vol')).toBe(false)
    expect(contentAllows(['ct-vol'], 'rootdir')).toBe(true)
    expect(contentAllows('none', 'images')).toBe(false)
    expect(contentAllows(undefined, 'images')).toBe(false)
  })

  it('splits and trims lists', () => {
    expect(contentList(' images , vm-state ,')).toEqual(['images', 'vm-state'])
  })

  it('pickers need VM disks for images and CT volumes for rootdir', () => {
    expect(defaultVolumeType('images')).toBe('vm-vol')
    expect(defaultVolumeType(['rootdir'])).toBe('ct-vol')
    expect(defaultVolumeType(['images', 'rootdir'])).toBeUndefined()
    expect(defaultVolumeType('iso')).toBeUndefined()
  })
})

describe('storageContents with volume types', () => {
  it('maps volume types to the generic type once', () => {
    expect(storageContents('vm-vol,vm-state,iso')).toEqual(['images', 'iso'])
    expect(storageContents('ct-vol')).toEqual(['rootdir'])
    expect(storageContents('none')).toEqual([])
  })
})
